import base64
import os
from pathlib import Path
from typing import Tuple

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.config import settings


_ENVELOPE_PREFIX = b"FINRISK-AESGCM\x01"
_NONCE_LENGTH = 12


def _key() -> bytes:
    value = settings.DATA_ENCRYPTION_KEY
    if not value:
        raise RuntimeError("Encrypted storage is unavailable because its key is not configured.")
    encoded = value.encode("ascii")
    padded = encoded + b"=" * (-len(encoded) % 4)
    key = base64.b64decode(padded, altchars=b"-_", validate=True)
    if len(key) != 32:
        raise RuntimeError("Encrypted storage requires a valid AES-256 key.")
    return key


def encrypt_bytes(plaintext: bytes, purpose: str) -> bytes:
    nonce = os.urandom(_NONCE_LENGTH)
    associated_data = f"FinRisk-AI:{purpose}:v1".encode("utf-8")
    ciphertext = AESGCM(_key()).encrypt(nonce, plaintext, associated_data)
    return _ENVELOPE_PREFIX + nonce + ciphertext


def decrypt_or_legacy(data: bytes, purpose: str) -> Tuple[bytes, bool]:
    if not data.startswith(_ENVELOPE_PREFIX):
        return data, False

    start = len(_ENVELOPE_PREFIX)
    if len(data) < start + _NONCE_LENGTH + 16:
        raise ValueError("Encrypted storage data is incomplete.")

    nonce = data[start:start + _NONCE_LENGTH]
    ciphertext = data[start + _NONCE_LENGTH:]
    associated_data = f"FinRisk-AI:{purpose}:v1".encode("utf-8")
    plaintext = AESGCM(_key()).decrypt(nonce, ciphertext, associated_data)
    return plaintext, True


def write_encrypted_file(path: Path, plaintext: bytes, purpose: str) -> None:
    temporary_path = path.with_name(f"{path.name}.{os.urandom(8).hex()}.tmp")
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary_path.write_bytes(encrypt_bytes(plaintext, purpose))
        if os.name != "nt":
            temporary_path.chmod(0o600)
        os.replace(temporary_path, path)
    finally:
        if temporary_path.exists():
            temporary_path.unlink()
