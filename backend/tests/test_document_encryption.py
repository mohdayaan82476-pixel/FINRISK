import asyncio
import io
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np
import pymupdf
from fastapi import UploadFile

from app.config import settings
from app.services.document_service import DocumentService
from app.services.storage_encryption import decrypt_or_legacy


class MemoryDocuments:
    def __init__(self):
        self.documents = []

    async def find_one(self, query):
        return next(
            (document.copy() for document in self.documents
             if all(document.get(key) == value for key, value in query.items())),
            None,
        )

    async def insert_one(self, document):
        stored = document.copy()
        stored["_id"] = "document-row"
        self.documents.append(stored)
        return SimpleNamespace(inserted_id=stored["_id"])

    async def update_one(self, query, update):
        for document in self.documents:
            if all(document.get(key) == value for key, value in query.items()):
                document.update(update.get("$set", update))
                return SimpleNamespace(modified_count=1)
        return SimpleNamespace(modified_count=0)

    async def delete_one(self, query):
        return SimpleNamespace(deleted_count=0)


class DocumentEncryptionTests(unittest.TestCase):
    def setUp(self):
        self.database = SimpleNamespace(documents=MemoryDocuments())
        self.vector_store = SimpleNamespace(
            add_documents=lambda chunks, vectors: None,
            remove_document=lambda document_id: None,
        )
        self.temp_dir = tempfile.TemporaryDirectory()
        self.upload_dir = Path(self.temp_dir.name)
        self.patches = [
            patch("app.services.document_service.get_database", return_value=self.database),
            patch.object(settings, "UPLOAD_DIR", self.upload_dir),
            patch("app.services.document_service.get_vector_store", return_value=self.vector_store),
            patch("app.services.document_service.embedding_service.embed_texts", return_value=np.ones((1, 384), dtype=np.float32)),
        ]
        for patcher in self.patches:
            patcher.start()

    def tearDown(self):
        for patcher in reversed(self.patches):
            patcher.stop()
        self.temp_dir.cleanup()

    def _pdf_bytes(self):
        document = pymupdf.open()
        page = document.new_page()
        page.insert_text((72, 72), "Sensitive financial policy evidence")
        content = document.tobytes()
        document.close()
        return content

    def test_pdf_upload_encrypts_file_and_keeps_reindex_functional(self):
        pdf_content = self._pdf_bytes()
        upload = UploadFile(
            filename="../../private-guideline.pdf",
            file=io.BytesIO(pdf_content),
        )
        service = DocumentService()

        result = asyncio.run(service.process_and_index_pdf(upload, "USR-TEST-1"))
        stored_path = Path(result["file_path"])
        stored_bytes = stored_path.read_bytes()
        decrypted, was_encrypted = decrypt_or_legacy(stored_bytes, "document")

        self.assertTrue(was_encrypted)
        self.assertEqual(decrypted, pdf_content)
        self.assertNotIn(b"%PDF-", stored_bytes)
        self.assertEqual(stored_path.parent, self.upload_dir.resolve())
        self.assertEqual(result["filename"], "private-guideline.pdf")

        reindexed = asyncio.run(service.reindex_document(result["document_id"], "USR-TEST-1"))
        self.assertEqual(reindexed["status"], "indexed")
        self.assertEqual(reindexed["total_pages"], 1)


if __name__ == "__main__":
    unittest.main()
