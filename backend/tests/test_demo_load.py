import asyncio
import unittest
from unittest.mock import AsyncMock, patch

from app.routers.dashboard import load_full_demo_data
from app.services.document_service import DocumentService


class DemoLoadTests(unittest.TestCase):
    def test_load_full_demo_data_combines_transactions_and_documents(self):
        tx_payload = {
            "total_processed": 130,
            "imported_count": 125,
            "skipped_duplicates": 0,
            "invalid_count": 5,
            "errors": [],
            "analyzed_alerts_count": 28,
        }
        doc_payload = {
            "total_files": 3,
            "indexed_count": 3,
            "skipped_duplicates": 0,
            "failed_count": 0,
        }

        with (
            patch(
                "app.routers.dashboard.TransactionService.load_demo_transactions",
                new=AsyncMock(return_value=tx_payload),
            ) as mock_tx,
            patch(
                "app.routers.dashboard.DocumentService.load_demo_documents",
                new=AsyncMock(return_value=doc_payload),
            ) as mock_docs,
            patch("app.routers.dashboard.record_audit_event", new=AsyncMock()) as mock_audit,
        ):
            response = asyncio.run(load_full_demo_data({"_id": "user-demo"}))

        mock_tx.assert_awaited_once_with("user-demo")
        mock_docs.assert_awaited_once_with("user-demo")
        mock_audit.assert_awaited_once()
        self.assertEqual(response.imported_count, 125)
        self.assertEqual(response.analyzed_alerts_count, 28)
        self.assertEqual(response.documents_total, 3)
        self.assertEqual(response.documents_indexed, 3)

    def test_load_demo_documents_discovers_sample_pdfs_and_skips_duplicates(self):
        class FakeDb:
            pass

        service = object.__new__(DocumentService)
        service.db = FakeDb()

        with patch.object(
            service,
            "process_and_index_pdf_bytes",
            new=AsyncMock(side_effect=[{"document_id": "DOC-1"}, None, {"document_id": "DOC-3"}]),
        ) as mock_index:
            result = asyncio.run(service.load_demo_documents("user-demo"))

        self.assertEqual(result["total_files"], 3)
        self.assertEqual(result["indexed_count"], 2)
        self.assertEqual(result["skipped_duplicates"], 1)
        self.assertEqual(result["failed_count"], 0)
        self.assertEqual(mock_index.await_count, 3)


if __name__ == "__main__":
    unittest.main()
