import asyncio
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import faiss
import numpy as np

from app.config import settings
from app.database import LocalAsyncDatabase
from app.services.retrieval_service import VectorStoreManager
from app.services.storage_encryption import decrypt_or_legacy


class LocalDatabasePersistenceTests(unittest.TestCase):
    def test_collection_writes_survive_reopening(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            store_path = Path(temporary_directory) / "local.json"
            database = LocalAsyncDatabase(store_path)
            asyncio.run(database.transactions.insert_one({
                "user_id": "user-1",
                "transaction_id": "txn-1",
                "amount": 42,
            }))
            self.assertNotIn(b"txn-1", store_path.read_bytes())

            reopened = LocalAsyncDatabase(store_path)
            transaction = asyncio.run(reopened.transactions.find_one({"transaction_id": "txn-1"}))

            self.assertEqual(transaction["amount"], 42)

    def test_existing_plaintext_local_database_is_migrated_without_data_loss(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            store_path = Path(temporary_directory) / "local.json"
            legacy_data = {
                "transactions": [{"transaction_id": "legacy-txn", "amount": 125}],
            }
            store_path.write_text(json.dumps(legacy_data), encoding="utf-8")

            database = LocalAsyncDatabase(store_path)
            transaction = asyncio.run(database.transactions.find_one({"transaction_id": "legacy-txn"}))
            stored_bytes = store_path.read_bytes()

            self.assertEqual(transaction["amount"], 125)
            self.assertNotIn(b"legacy-txn", stored_bytes)
            plaintext, encrypted = decrypt_or_legacy(stored_bytes, "local-database")
            self.assertTrue(encrypted)
            self.assertIn(b"legacy-txn", plaintext)

    def test_failed_writes_raise_and_roll_back_mutations(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            store_path = Path(temporary_directory) / "local.json"
            database = LocalAsyncDatabase(store_path)
            asyncio.run(database.transactions.insert_one({"transaction_id": "txn-1", "status": "new"}))
            store_path.unlink()
            store_path.mkdir()

            with self.assertRaises(RuntimeError):
                asyncio.run(database.transactions.update_one(
                    {"transaction_id": "txn-1"},
                    {"$set": {"status": "updated"}},
                ))
            transaction = asyncio.run(database.transactions.find_one({"transaction_id": "txn-1"}))
            self.assertEqual(transaction["status"], "new")

            with self.assertRaises(RuntimeError):
                asyncio.run(database.transactions.delete_one({"transaction_id": "txn-1"}))
            self.assertIsNotNone(asyncio.run(database.transactions.find_one({"transaction_id": "txn-1"})))

            store_path.rmdir()


class VectorStorePersistenceTests(unittest.TestCase):
    def test_vectors_survive_reload_and_incomplete_index_is_rejected(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            with patch.object(settings, "FAISS_DIR", Path(temporary_directory)):
                store = VectorStoreManager("user-1")
                vector = np.zeros((1, 384), dtype=np.float32)
                vector[0, 0] = 1
                store.add_documents(
                    [{"document_id": "doc-1", "content": "evidence"}],
                    vector,
                )
                self.assertNotIn(b"evidence", store.metadata_file.read_bytes())

                reloaded = VectorStoreManager("user-1")
                result = reloaded.search(vector, top_k=1)
                self.assertEqual(result[0]["content"], "evidence")

                reloaded.metadata_file.unlink()
                with self.assertRaises(RuntimeError):
                    VectorStoreManager("user-1")

    def test_existing_plaintext_vector_files_are_migrated_and_searchable(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            with patch.object(settings, "FAISS_DIR", Path(temporary_directory)):
                index = faiss.IndexFlatIP(384)
                vector = np.zeros((1, 384), dtype=np.float32)
                vector[0, 3] = 1
                index.add(vector)
                faiss.write_index(index, str(Path(temporary_directory) / "faiss_legacy-user.bin"))
                metadata_path = Path(temporary_directory) / "metadata_legacy-user.json"
                metadata_path.write_text(
                    json.dumps([{"document_id": "legacy-doc", "content": "retained evidence"}]),
                    encoding="utf-8",
                )

                reloaded = VectorStoreManager("legacy-user")
                result = reloaded.search(vector, top_k=1)
                index_bytes, index_encrypted = decrypt_or_legacy(
                    reloaded.index_file.read_bytes(),
                    "faiss-index",
                )
                metadata_bytes, metadata_encrypted = decrypt_or_legacy(
                    reloaded.metadata_file.read_bytes(),
                    "faiss-metadata",
                )

                self.assertEqual(result[0]["content"], "retained evidence")
                self.assertTrue(index_encrypted)
                self.assertTrue(metadata_encrypted)
                self.assertTrue(index_bytes)
                self.assertIn(b"retained evidence", metadata_bytes)

    def test_vector_save_failure_is_reported(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            with patch.object(settings, "FAISS_DIR", Path(temporary_directory)):
                store = VectorStoreManager("user-1")
                with patch("app.services.retrieval_service.os.replace", side_effect=OSError("disk full")):
                    with self.assertRaises(RuntimeError):
                        store.add_documents(
                            [{"document_id": "doc-1", "content": "evidence"}],
                            np.ones((1, 384), dtype=np.float32),
                        )


if __name__ == "__main__":
    unittest.main()
