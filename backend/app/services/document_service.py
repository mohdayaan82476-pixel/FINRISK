import os
import re
import hashlib
import uuid
import logging
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional
import pymupdf # PyMuPDF
from fastapi import HTTPException, UploadFile
from app.config import settings
from app.database import get_database
from app.services.embedding_service import embedding_service
from app.services.retrieval_service import get_vector_store
from app.services.storage_encryption import decrypt_or_legacy, write_encrypted_file
from app.services.audit_service import record_audit_event

logger = logging.getLogger("finrisk.documents")
MAX_PDF_BYTES = 25 * 1024 * 1024

class DocumentService:
    def __init__(self):
        self.db = get_database()

    def clean_text(self, text: str) -> str:
        """Cleans and normalizes extracted PDF text."""
        text = re.sub(r'\s+', ' ', text)
        text = re.sub(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\xff]', '', text)
        return text.strip()

    def chunk_text(
        self,
        text: str,
        page_num: int,
        document_id: str,
        filename: str,
        chunk_size_chars: int = 2000, # Approx 500-600 tokens
        overlap_chars: int = 300,
    ) -> List[Dict[str, Any]]:
        """
        Splits text into chunks preserving page number, chunk ID and document metadata.
        """
        chunks = []
        if not text:
            return chunks

        start = 0
        chunk_index = 1

        while start < len(text):
            end = min(start + chunk_size_chars, len(text))
            chunk_content = text[start:end].strip()

            if chunk_content:
                chunks.append({
                    "chunk_id": f"{document_id}_p{page_num}_c{chunk_index}",
                    "document_id": document_id,
                    "document_name": filename,
                    "page_number": page_num,
                    "content": chunk_content,
                })
                chunk_index += 1

            if end == len(text):
                break
            start += chunk_size_chars - overlap_chars

        return chunks

    def _extract_and_index(
        self,
        pdf_content: bytes,
        document_id: str,
        filename: str,
        user_id: str,
    ) -> tuple[int, int]:
        all_chunks = []
        try:
            with pymupdf.open(stream=pdf_content, filetype="pdf") as doc:
                total_pages = doc.page_count
                for page_idx in range(total_pages):
                    page = doc.load_page(page_idx)
                    cleaned = self.clean_text(page.get_text("text"))
                    if cleaned:
                        all_chunks.extend(self.chunk_text(
                            text=cleaned,
                            page_num=page_idx + 1,
                            document_id=document_id,
                            filename=filename,
                        ))
        except Exception as error:
            raise ValueError("The uploaded file is not a readable PDF.") from error

        if not all_chunks:
            raise ValueError("No extractable text was found in the uploaded PDF.")

        embeddings = embedding_service.embed_texts([chunk["content"] for chunk in all_chunks])
        get_vector_store(user_id).add_documents(all_chunks, embeddings)
        return total_pages, len(all_chunks)

    async def process_and_index_pdf_bytes(
        self,
        content: bytes,
        original_filename: str,
        user_id: str,
        doc_type: str = "Financial Guideline",
        skip_duplicate: bool = False,
    ) -> Optional[Dict[str, Any]]:
        """
        Validates raw PDF bytes, encrypts and persists the file, extracts text with PyMuPDF,
        chunks, embeds, and indexes into the user's FAISS store.
        """
        # Restrict the persisted path to a basename controlled by the service.
        filename = Path((original_filename or "").replace("\\", "/")).name
        if not filename or filename in (".", "..") or not filename.lower().endswith(".pdf"):
            raise HTTPException(status_code=400, detail="Only PDF documents (.pdf) are supported.")

        if len(content) > MAX_PDF_BYTES:
            raise HTTPException(status_code=400, detail="File size exceeds maximum allowable limit of 25 MB.")
        if len(content) == 0:
            raise HTTPException(status_code=400, detail="Uploaded file is empty.")
        if b"%PDF-" not in content[:1024]:
            raise HTTPException(status_code=400, detail="The uploaded file does not have a valid PDF signature.")

        content_sha256 = hashlib.sha256(content).hexdigest()
        duplicate = await self.db.documents.find_one({
            "user_id": user_id,
            "content_sha256": content_sha256,
        })
        if duplicate:
            if skip_duplicate:
                return None
            raise HTTPException(
                status_code=409,
                detail=f'This PDF is already uploaded as "{duplicate.get("filename", "an existing document")}".',
            )

        document_id = f"DOC-{uuid.uuid4().hex[:8].upper()}"
        upload_dir = settings.UPLOAD_DIR.resolve()
        save_path = (upload_dir / f"{document_id}_{filename}.enc").resolve()
        if save_path.parent != upload_dir:
            raise HTTPException(status_code=400, detail="Invalid PDF filename.")

        write_encrypted_file(save_path, content, "document")

        now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
        doc_record = {
            "document_id": document_id,
            "filename": filename,
            "file_size": len(content),
            "doc_type": doc_type,
            "file_path": str(save_path),
            "content_sha256": content_sha256,
            "total_pages": 0,
            "total_chunks": 0,
            "status": "processing",
            "user_id": user_id,
            "created_at": now_str,
        }
        try:
            await self.db.documents.insert_one(doc_record)
        except Exception:
            if save_path.exists():
                save_path.unlink()
            raise

        try:
            total_pages, total_chunks = self._extract_and_index(content, document_id, filename, user_id)

            # Update document status to indexed
            await self.db.documents.update_one(
                {"document_id": document_id},
                {
                    "$set": {
                        "total_pages": total_pages,
                        "total_chunks": total_chunks,
                        "status": "indexed",
                    }
                }
            )

            doc_record["total_pages"] = total_pages
            doc_record["total_chunks"] = total_chunks
            doc_record["status"] = "indexed"
            doc_record["id"] = str(doc_record.get("_id", document_id))
            return doc_record

        except Exception as e:
            logger.error("Failed to process uploaded PDF (%s).", type(e).__name__)
            error_message = (
                "No extractable text was found in the uploaded PDF."
                if isinstance(e, ValueError)
                else "The PDF could not be extracted or indexed. Verify that it is a valid, text-readable PDF."
            )
            await self.db.documents.update_one(
                {"document_id": document_id},
                {
                    "$set": {
                        "status": "failed",
                        "error_message": error_message,
                    }
                }
            )
            await record_audit_event(
                user_id,
                "document.indexing.failed",
                "document",
                document_id,
                changes={"error_type": type(e).__name__},
            )
            raise HTTPException(
                status_code=422 if isinstance(e, ValueError) else 500,
                detail=error_message,
            ) from e

    async def process_and_index_pdf(
        self,
        file: UploadFile,
        user_id: str,
        doc_type: str = "Financial Guideline",
    ) -> Dict[str, Any]:
        """
        Processes PDF upload, extracts page-wise text with PyMuPDF, chunks, embeds, and indexes into FAISS.
        """
        content = await file.read(MAX_PDF_BYTES + 1)
        result = await self.process_and_index_pdf_bytes(
            content=content,
            original_filename=file.filename or "",
            user_id=user_id,
            doc_type=doc_type,
            skip_duplicate=False,
        )
        assert result is not None
        return result

    async def load_demo_documents(self, user_id: str) -> Dict[str, Any]:
        """
        Loads and indexes compliance PDFs from sample_data/sample_documents into the user's library.
        """
        docs_dir = settings.SAMPLE_DATA_DIR / "sample_documents"
        if not docs_dir.is_dir():
            docs_dir = settings.BASE_DIR.parent / "sample_data" / "sample_documents"
        if not docs_dir.is_dir():
            return {"total_files": 0, "indexed_count": 0, "skipped_duplicates": 0, "failed_count": 0}

        pdf_paths = sorted(docs_dir.glob("*.pdf"))
        indexed_count = 0
        skipped_duplicates = 0
        failed_count = 0

        for pdf_path in pdf_paths:
            doc_type = (
                "AML/CFT Guideline"
                if "AML" in pdf_path.name.upper()
                else "Regulatory Circular"
                if "CIRCULAR" in pdf_path.name.upper()
                else "Fraud Typology"
            )
            try:
                content = pdf_path.read_bytes()
                result = await self.process_and_index_pdf_bytes(
                    content=content,
                    original_filename=pdf_path.name,
                    user_id=user_id,
                    doc_type=doc_type,
                    skip_duplicate=True,
                )
                if result is None:
                    skipped_duplicates += 1
                else:
                    indexed_count += 1
            except Exception as error:
                logger.warning("Skipping demo document %s (%s).", pdf_path.name, type(error).__name__)
                failed_count += 1

        return {
            "total_files": len(pdf_paths),
            "indexed_count": indexed_count,
            "skipped_duplicates": skipped_duplicates,
            "failed_count": failed_count,
        }

    async def reindex_document(self, document_id: str, user_id: str) -> Dict[str, Any]:
        doc_record = await self.db.documents.find_one({
            "document_id": document_id,
            "user_id": user_id,
        })
        if not doc_record:
            raise HTTPException(status_code=404, detail="Document not found.")

        upload_dir = settings.UPLOAD_DIR.resolve()
        save_path = Path(doc_record.get("file_path", "")).resolve()
        if save_path.parent != upload_dir or not save_path.is_file():
            raise HTTPException(status_code=404, detail="The original PDF file is unavailable for re-indexing.")
        pdf_content, encrypted = decrypt_or_legacy(save_path.read_bytes(), "document")
        if not encrypted:
            write_encrypted_file(save_path, pdf_content, "document")

        get_vector_store(user_id).remove_document(document_id)
        await self.db.documents.update_one(
            {"document_id": document_id, "user_id": user_id},
            {"$set": {"status": "processing", "total_pages": 0, "total_chunks": 0, "error_message": None}},
        )
        try:
            total_pages, total_chunks = self._extract_and_index(
                pdf_content,
                document_id,
                doc_record["filename"],
                user_id,
            )
        except Exception as error:
            logger.error("Failed to re-index PDF document (%s).", type(error).__name__)
            message = (
                "No extractable text was found in the uploaded PDF."
                if isinstance(error, ValueError)
                else "The PDF could not be extracted or indexed. Verify that it is a valid, text-readable PDF."
            )
            await self.db.documents.update_one(
                {"document_id": document_id, "user_id": user_id},
                {"$set": {"status": "failed", "error_message": message}},
            )
            await record_audit_event(
                user_id,
                "document.reindex.failed",
                "document",
                document_id,
                changes={"error_type": type(error).__name__},
            )
            raise HTTPException(status_code=422 if isinstance(error, ValueError) else 500, detail=message) from error

        await self.db.documents.update_one(
            {"document_id": document_id, "user_id": user_id},
            {"$set": {"total_pages": total_pages, "total_chunks": total_chunks, "status": "indexed", "error_message": None}},
        )
        doc_record.update({
            "total_pages": total_pages,
            "total_chunks": total_chunks,
            "status": "indexed",
            "error_message": None,
        })
        doc_record["id"] = str(doc_record.get("_id", document_id))
        return doc_record

    async def delete_document(self, document_id: str, user_id: str) -> bool:
        """
        Deletes a document record, deletes physical file, and removes vectors from FAISS.
        """
        doc = await self.db.documents.find_one({"document_id": document_id, "user_id": user_id})
        if not doc:
            raise HTTPException(status_code=404, detail="Document not found or unauthorized.")

        # Delete physical file
        file_path = doc.get("file_path")
        if file_path:
            resolved_path = Path(file_path).resolve()
            if resolved_path.parent != settings.UPLOAD_DIR.resolve():
                raise HTTPException(status_code=500, detail="The stored document path is invalid.")
        else:
            resolved_path = None
        if resolved_path and resolved_path.exists():
            try:
                os.remove(resolved_path)
            except Exception as e:
                logger.error("Failed to remove PDF file (%s).", type(e).__name__)
                raise HTTPException(status_code=500, detail="The document file could not be removed.") from e

        vector_store = get_vector_store(user_id)
        vector_store.remove_document(document_id)

        # Delete record from database
        await self.db.documents.delete_one({"_id": doc["_id"]})
        return True
