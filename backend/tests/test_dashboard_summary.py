import asyncio
import unittest
from unittest.mock import patch

from app.routers.dashboard import get_dashboard_summary


class AsyncCursor:
    def __init__(self, documents):
        self.documents = documents

    async def to_list(self, length=None):
        return self.documents[:length] if length is not None else list(self.documents)


class MemoryCollection:
    def __init__(self, documents):
        self.documents = documents

    def find(self, query=None):
        query = query or {}
        return AsyncCursor([
            document for document in self.documents
            if all(
                document.get(key) in value["$in"] if isinstance(value, dict) and "$in" in value
                else document.get(key) == value
                for key, value in query.items()
            )
        ])

    async def count_documents(self, query):
        return len(await self.find(query).to_list(None))


class DashboardSummaryTests(unittest.TestCase):
    def test_summary_separates_currency_and_counts_actual_statuses(self):
        class Database:
            transactions = MemoryCollection([
                {
                    "user_id": "user-1",
                    "amount": 1250,
                    "currency": "USD",
                    "transaction_status": "successful",
                    "risk_score": 65,
                    "risk_category": "High",
                },
                {
                    "user_id": "user-1",
                    "amount": 300,
                    "currency": "INR",
                    "transaction_status": "declined",
                    "risk_score": 20,
                    "risk_category": "Low",
                },
            ])
            risk_alerts = MemoryCollection([{"user_id": "user-1", "alert_id": "ALT-1"}])
            investigations = MemoryCollection([
                {"user_id": "user-1", "status": "Under Investigation"},
                {"user_id": "user-1", "status": "Resolved"},
                {"user_id": "user-1", "status": "Dismissed"},
            ])
            documents = MemoryCollection([
                {"user_id": "user-1", "status": "indexed"},
                {"user_id": "user-1", "status": "processing"},
            ])
            audit_logs = MemoryCollection([
                {
                    "user_id": "user-1",
                    "action": "transaction.csv_imported",
                    "changes": {"skipped_duplicates": 2, "invalid_count": 1},
                },
                {
                    "user_id": "user-1",
                    "action": "transaction.demo_imported",
                    "changes": {"skipped_duplicates": 1, "invalid_count": 1},
                },
            ])

        with patch("app.routers.dashboard.get_database", return_value=Database()):
            summary = asyncio.run(get_dashboard_summary({"_id": "user-1"}))

        self.assertEqual(summary.total_transactions, 2)
        self.assertEqual(summary.total_volume, 300)
        self.assertEqual(summary.total_volume_by_currency, {"USD": 1250.0, "INR": 300.0})
        self.assertEqual((summary.successful_transactions, summary.failed_transactions), (1, 1))
        self.assertEqual(summary.flagged_transactions, 1)
        self.assertEqual((summary.active_investigations, summary.resolved_investigations), (1, 1))
        self.assertEqual((summary.uploaded_documents, summary.indexed_documents), (2, 1))
        self.assertEqual((summary.duplicate_records, summary.invalid_records), (3, 2))


if __name__ == "__main__":
    unittest.main()
