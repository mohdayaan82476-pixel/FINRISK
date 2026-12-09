import logging
from typing import List, Union
import numpy as np

logger = logging.getLogger("finrisk.embeddings")

class EmbeddingService:
    _instance = None
    _model = None

    def __new__(cls):
        if cls._instance is None:
            cls._instance = super(EmbeddingService, cls).__new__(cls)
        return cls._instance

    def _load_model(self):
        if self._model is None:
            logger.info("Initializing SentenceTransformer with model: all-MiniLM-L6-v2...")
            from sentence_transformers import SentenceTransformer
            self._model = SentenceTransformer("all-MiniLM-L6-v2")
            logger.info("SentenceTransformer model loaded successfully.")

    def embed_texts(self, texts: List[str]) -> np.ndarray:
        """
        Generates normalized dense embeddings (384-dim) for a list of texts.
        """
        self._load_model()
        if not texts:
            return np.empty((0, 384), dtype=np.float32)
        
        embeddings = self._model.encode(
            texts,
            batch_size=32,
            show_progress_bar=False,
            normalize_embeddings=True,
            convert_to_numpy=True
        )
        return embeddings.astype(np.float32)

    def embed_query(self, query: str) -> np.ndarray:
        """
        Generates normalized dense embedding for a single search query string.
        """
        self._load_model()
        embedding = self._model.encode(
            [query],
            normalize_embeddings=True,
            convert_to_numpy=True
        )
        return embedding.astype(np.float32)

embedding_service = EmbeddingService()
