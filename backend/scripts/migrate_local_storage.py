import re
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))

from app.config import settings
from app.database import LocalAsyncDatabase
from app.services.retrieval_service import VectorStoreManager
from app.services.storage_encryption import decrypt_or_legacy, write_encrypted_file


def main() -> int:
    migrated_documents = 0
    for path in settings.UPLOAD_DIR.iterdir():
        if not path.is_file():
            continue
        plaintext, encrypted = decrypt_or_legacy(path.read_bytes(), "document")
        if not encrypted:
            write_encrypted_file(path, plaintext, "document")
            migrated_documents += 1

    vector_files = list(settings.FAISS_DIR.glob("faiss_*.bin"))
    user_ids = []
    for path in vector_files:
        user_id = path.stem.removeprefix("faiss_")
        if not re.fullmatch(r"[A-Za-z0-9_-]+", user_id):
            raise RuntimeError("A persisted vector index has an invalid owner identifier.")
        user_ids.append(user_id)

    searchable_stores = 0
    for user_id in user_ids:
        store = VectorStoreManager(user_id)
        if store.index.ntotal:
            query = store.index.reconstruct(0).reshape(1, -1)
            if not store.search(query, top_k=1):
                raise RuntimeError("A persisted vector store could not retrieve its existing document metadata.")
            searchable_stores += 1

    metadata_files = list(settings.FAISS_DIR.glob("metadata_*.json"))
    if len(metadata_files) != len(vector_files):
        raise RuntimeError("The persisted vector index and metadata files are incomplete.")

    local_database = settings.STORAGE_DIR / "finrisk_local_db.json"
    if local_database.exists():
        LocalAsyncDatabase(local_database)

    print(
        "Encrypted legacy storage in place. "
        f"PDF files migrated: {migrated_documents}; "
        f"vector stores verified: {len(user_ids)}; "
        f"stores with retrieval verified: {searchable_stores}; "
        f"local database present: {local_database.exists()}."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
