import asyncio
import re
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pymupdf
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import audit as audit_router
from app.routers import reports as reports_router
from app.services.auth_service import get_current_user


class AsyncCursor:
    def __init__(self, docs):
        self._docs = list(docs)
        self._skip = 0
        self._limit = None

    def sort(self, key, direction=-1):
        self._docs.sort(key=lambda d: str(d.get(key, "")), reverse=(direction == -1))
        return self

    def skip(self, n):
        self._skip = n
        return self

    def limit(self, n):
        self._limit = n
        return self

    async def to_list(self, length=None):
        sliced = self._docs[self._skip:]
        if self._limit is not None:
            sliced = sliced[:self._limit]
        if length is not None:
            sliced = sliced[:length]
        return [d.copy() for d in sliced]


class MemoryCollection:
    def __init__(self, docs=None):
        self.documents = list(docs or [])

    def _matches(self, doc, query):
        return all(doc.get(k) == v for k, v in (query or {}).items())

    async def find_one(self, query):
        return next((d.copy() for d in self.documents if self._matches(d, query)), None)

    def find(self, query=None):
        return AsyncCursor([d for d in self.documents if self._matches(d, query)])

    async def insert_one(self, doc):
        self.documents.append(doc.copy())
        return SimpleNamespace(inserted_id=doc.get("_id", "row-1"))

    async def count_documents(self, query=None):
        return sum(1 for d in self.documents if self._matches(d, query))


class AuditAndComplianceExportTests(unittest.TestCase):
    def test_audit_endpoint_enriches_actor_role_status_and_filters_category(self):
        db = SimpleNamespace(
            users=MemoryCollection([
                {
                    "_id": "USR-1",
                    "email": "analyst@finrisk.ai",
                    "full_name": "Alex Analyst",
                    "role": "risk_analyst",
                },
                {
                    "_id": "USR-2",
                    "email": "admin@finrisk.ai",
                    "full_name": "Sys Admin",
                    "role": "admin",
                },
            ]),
            audit_logs=MemoryCollection([
                {
                    "event_id": "AUD-1",
                    "user_id": "USR-1",
                    "action": "auth.login",
                    "entity_type": "user",
                    "entity_id": "USR-1",
                    "timestamp": "2026-11-25T10:00:00+00:00",
                    "changes": {},
                },
                {
                    "event_id": "AUD-2",
                    "user_id": "USR-1",
                    "action": "document.encrypted",
                    "entity_type": "document",
                    "entity_id": "DOC-1",
                    "timestamp": "2026-11-25T10:05:00+00:00",
                    "changes": {"encryption": "AES-256-GCM"},
                },
                {
                    "event_id": "AUD-3",
                    "user_id": None,
                    "action": "auth.login.failed",
                    "entity_type": "user",
                    "entity_id": None,
                    "timestamp": "2026-11-25T10:10:00+00:00",
                    "changes": {"identity_supplied": True},
                },
            ]),
        )

        app = FastAPI()
        app.include_router(audit_router.router)
        app.dependency_overrides[get_current_user] = lambda: {"_id": "USR-2", "role": "admin"}

        with patch("app.routers.audit.get_database", return_value=db):
            client = TestClient(app)
            all_resp = client.get("/audit/")
            enc_resp = client.get("/audit/?category=encryption")
            summary_resp = client.get("/audit/security-summary")

        self.assertEqual(all_resp.status_code, 200)
        payload = all_resp.json()
        self.assertEqual(payload["total"], 3)
        events_by_id = {e["event_id"]: e for e in payload["events"]}
        self.assertEqual(events_by_id["AUD-1"]["actor_role"], "risk_analyst")
        self.assertEqual(events_by_id["AUD-1"]["status"], "success")
        self.assertEqual(events_by_id["AUD-2"]["category"], "encryption")
        self.assertEqual(events_by_id["AUD-3"]["status"], "failed")
        self.assertEqual(events_by_id["AUD-3"]["actor_role"], "unauthenticated")

        self.assertEqual(enc_resp.status_code, 200)
        self.assertEqual(enc_resp.json()["total"], 1)
        self.assertEqual(enc_resp.json()["events"][0]["event_id"], "AUD-2")

        self.assertEqual(summary_resp.status_code, 200)
        sec = summary_resp.json()
        self.assertEqual(sec["storage_encryption"], "AES-256-GCM")
        self.assertEqual(sec["event_counts"]["failed"], 1)

    def test_compliance_summary_pdf_export_contains_metrics_tags_and_mitigation(self):
        db = SimpleNamespace(
            transactions=MemoryCollection([
                {
                    "user_id": "USR-1",
                    "transaction_id": "TXN-HIGH-1",
                    "account_id": "ACC-01",
                    "amount": 95000.0,
                    "currency": "INR",
                    "risk_score": 70,
                    "risk_category": "High",
                },
                {
                    "user_id": "USR-1",
                    "transaction_id": "TXN-LOW-1",
                    "account_id": "ACC-01",
                    "amount": 1200.0,
                    "currency": "INR",
                    "risk_score": 0,
                    "risk_category": "Low",
                },
            ]),
            risk_alerts=MemoryCollection([
                {
                    "user_id": "USR-1",
                    "alert_id": "ALT-1",
                    "transaction_id": "TXN-HIGH-1",
                    "account_id": "ACC-01",
                    "amount": 95000.0,
                    "currency": "INR",
                    "risk_score": 70,
                    "risk_category": "High",
                    "triggered_rules": [
                        {
                            "rule_id": "RULE-HIGH-AMOUNT",
                            "rule_name": "High Transaction Amount",
                            "weight": 25,
                            "description": "Exceeds threshold",
                        },
                        {
                            "rule_id": "RULE-UNUSUAL-TIMING",
                            "rule_name": "Unusual Transaction Timing",
                            "weight": 15,
                            "description": "Nocturnal activity",
                        },
                    ],
                },
            ]),
            documents=MemoryCollection([{"user_id": "USR-1", "status": "indexed"}]),
            audit_logs=MemoryCollection([]),
        )

        app = FastAPI()
        app.include_router(reports_router.router)
        app.dependency_overrides[get_current_user] = lambda: {
            "_id": "USR-1",
            "full_name": "Alex Analyst",
            "role": "risk_analyst",
        }

        with (
            patch("app.routers.reports.get_database", return_value=db),
            patch("app.routers.reports.record_audit_event", new=AsyncMock()) as mock_audit,
            patch("app.routers.reports.settings.GEMINI_API_KEY", ""),
        ):
            client = TestClient(app)
            resp = client.get("/reports/compliance-summary")

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.headers["content-type"], "application/pdf")
        self.assertTrue(resp.content.startswith(b"%PDF"))
        mock_audit.assert_awaited_once()

        with pymupdf.open(stream=resp.content, filetype="pdf") as pdf:
            text = re.sub(r"\s+", " ", "\n".join(page.get_text() for page in pdf))

        self.assertIn("TXN-HIGH-1", text)
        self.assertIn("Amount Anomaly", text)
        self.assertIn("Off-Hours", text)
        self.assertIn("Enhanced Due Diligence", text)
        self.assertNotIn("\ufffd", text)


if __name__ == "__main__":
    unittest.main()
