import os
import json
import logging
import re
import uuid
from pathlib import Path
from typing import Any, Dict, List, Tuple
import faiss
import numpy as np
from app.config import settings
from app.services.storage_encryption import decrypt_or_legacy, encrypt_bytes

logger = logging.getLogger("finrisk.retrieval")

class VectorStoreManager:
    def __init__(self, user_id: str):
        if not re.fullmatch(r"[A-Za-z0-9_-]+", user_id):
            raise ValueError("The user identifier is invalid for vector storage.")
        self.user_id = user_id
        self.dimension = 384 # all-MiniLM-L6-v2 dimension
        self.index_file = settings.FAISS_DIR / f"faiss_{user_id}.bin"
        self.metadata_file = settings.FAISS_DIR / f"metadata_{user_id}.json"
        self.index = None
        self.metadata: List[Dict[str, Any]] = []
        self._load_or_create()

    def _load_or_create(self):
        settings.FAISS_DIR.mkdir(parents=True, exist_ok=True)
        index_exists = self.index_file.exists()
        metadata_exists = self.metadata_file.exists()
        if index_exists != metadata_exists:
            raise RuntimeError("The persisted vector index is incomplete; restore both index and metadata files.")
        if index_exists:
            try:
                index_bytes, index_encrypted = decrypt_or_legacy(
                    self.index_file.read_bytes(),
                    "faiss-index",
                )
                metadata_bytes, metadata_encrypted = decrypt_or_legacy(
                    self.metadata_file.read_bytes(),
                    "faiss-metadata",
                )
                self.index = faiss.deserialize_index(np.frombuffer(index_bytes, dtype=np.uint8))
                self.metadata = json.loads(metadata_bytes.decode("utf-8"))
                if self.index.d != self.dimension or self.index.ntotal != len(self.metadata):
                    raise ValueError("Vector index and metadata dimensions do not match.")
                if not index_encrypted or not metadata_encrypted:
                    self.save()
                logger.info("Loaded existing FAISS index (%s vectors).", self.index.ntotal)
                return
            except Exception as e:
                logger.error("Failed loading the persisted vector index (%s).", type(e).__name__)
                raise RuntimeError("The persisted document index could not be loaded.") from e

        # Create new normalized Inner Product (cosine) index
        self.index = faiss.IndexFlatIP(self.dimension)
        self.metadata = []

    def save(self):
        temp_id = uuid.uuid4().hex
        index_temp = self.index_file.with_name(f"{self.index_file.name}.{temp_id}.tmp")
        metadata_temp = self.metadata_file.with_name(f"{self.metadata_file.name}.{temp_id}.tmp")
        try:
            settings.FAISS_DIR.mkdir(parents=True, exist_ok=True)
            index_content = encrypt_bytes(
                faiss.serialize_index(self.index).tobytes(),
                "faiss-index",
            )
            metadata_content = encrypt_bytes(
                json.dumps(self.metadata, indent=2).encode("utf-8"),
                "faiss-metadata",
            )
            with open(index_temp, "wb") as f:
                f.write(index_content)
                f.flush()
                os.fsync(f.fileno())
            with open(metadata_temp, "wb") as f:
                f.write(metadata_content)
                f.flush()
                os.fsync(f.fileno())
            if os.name != "nt":
                index_temp.chmod(0o600)
                metadata_temp.chmod(0o600)
            os.replace(metadata_temp, self.metadata_file)
            os.replace(index_temp, self.index_file)
            logger.info("Persisted FAISS index (%s vectors).", self.index.ntotal)
        except Exception as e:
            logger.error("Could not persist the document vector index (%s).", type(e).__name__)
            for temporary_file in (index_temp, metadata_temp):
                if temporary_file.exists():
                    temporary_file.unlink()
            raise RuntimeError("The document vector index could not be saved.") from e

    def add_documents(self, chunks: List[Dict[str, Any]], embeddings: np.ndarray):
        """
        Adds text chunk metadata and their corresponding dense vectors to FAISS.
        """
        if len(chunks) == 0:
            return
        if (
            embeddings.ndim != 2
            or embeddings.shape[0] != len(chunks)
            or embeddings.shape[1] != self.dimension
            or not np.isfinite(embeddings).all()
        ):
            raise ValueError("Embeddings must be finite, match the chunk count, and use the configured vector dimension.")

        self.index.add(embeddings)
        self.metadata.extend(chunks)
        self.save()

    def search(self, query_vector: np.ndarray, top_k: int = 5, min_score: float = 0.25) -> List[Dict[str, Any]]:
        """
        Performs semantic similarity search over stored vectors and returns top K chunks.
        """
        if self.index is None or self.index.ntotal == 0 or len(self.metadata) == 0:
            return []
        if query_vector.shape != (1, self.dimension) or not np.isfinite(query_vector).all():
            raise ValueError("Query embedding has an invalid shape or non-finite values.")

        k = min(top_k, self.index.ntotal)
        scores, indices = self.index.search(query_vector, k)

        results = []
        for score, idx in zip(scores[0], indices[0]):
            if idx != -1 and idx < len(self.metadata):
                chunk_data = self.metadata[idx].copy()
                chunk_data["relevance_score"] = float(score)
                if float(score) >= min_score:
                    results.append(chunk_data)

        return results

    def remove_document(self, document_id: str):
        """
        Purges all chunks associated with document_id and rebuilds the FAISS index
        to guarantee deleted documents never appear in search results.
        """
        if not self.metadata:
            return

        retained_metadata = []
        retained_indices = []

        for idx, item in enumerate(self.metadata):
            if item.get("document_id") != document_id:
                retained_metadata.append(item)
                retained_indices.append(idx)

        # If no vectors removed, return
        if len(retained_metadata) == len(self.metadata):
            return

        # Rebuild index from scratch with remaining vectors
        new_index = faiss.IndexFlatIP(self.dimension)
        if retained_indices:
            # Reconstruct embeddings
            vectors = np.vstack([self.index.reconstruct(i) for i in retained_indices])
            new_index.add(vectors)

        self.index = new_index
        self.metadata = retained_metadata
        self.save()
        logger.info("Purged document vectors. Remaining vectors: %s.", self.index.ntotal)

def get_vector_store(user_id: str) -> VectorStoreManager:
    return VectorStoreManager(user_id)
