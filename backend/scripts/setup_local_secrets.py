import base64
import hashlib
import os
import re
import secrets
import sys
import uuid
from pathlib import Path

from dotenv import dotenv_values


BACKEND_DIR = Path(__file__).resolve().parents[1]
ENV_PATH = BACKEND_DIR / ".env"
_RETIRED_JWT_SECRET_HASH = "2ad95fd5812c53862bb4ead4a915b2f94148952a89a52e8503d7157270bdd1f1"


def _set_or_preserve(lines: list[str], key: str, value: str, configured_value: str | None) -> bool:
    if configured_value and configured_value.strip():
        return False

    pattern = re.compile(rf"^\s*{re.escape(key)}\s*=")
    for index, line in enumerate(lines):
        if pattern.match(line):
            lines[index] = f"{key}={value}"
            return True

    lines.append(f"{key}={value}")
    return True


def _set_value(lines: list[str], key: str, value: str) -> bool:
    pattern = re.compile(rf"^\s*{re.escape(key)}\s*=")
    for index, line in enumerate(lines):
        if pattern.match(line):
            if line.split("=", 1)[1].strip() == value:
                return False
            lines[index] = f"{key}={value}"
            return True
    lines.append(f"{key}={value}")
    return True


def main() -> int:
    if ENV_PATH.exists():
        lines = ENV_PATH.read_text(encoding="utf-8").splitlines()
        configured = dotenv_values(ENV_PATH)
    else:
        example = BACKEND_DIR / ".env.example"
        lines = example.read_text(encoding="utf-8").splitlines() if example.exists() else []
        configured = dotenv_values(example) if example.exists() else {}

    generated = []
    existing_jwt_secret = configured.get("JWT_SECRET_KEY")
    if existing_jwt_secret:
        secret_bytes = existing_jwt_secret.encode("utf-8")
        if (
            len(secret_bytes) < 32
            or hashlib.sha256(secret_bytes).hexdigest() == _RETIRED_JWT_SECRET_HASH
        ):
            existing_jwt_secret = None
    if _set_or_preserve(lines, "JWT_SECRET_KEY", secrets.token_urlsafe(48), existing_jwt_secret):
        generated.append("JWT_SECRET_KEY")
    encryption_key = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode("ascii")
    if _set_or_preserve(lines, "DATA_ENCRYPTION_KEY", encryption_key, configured.get("DATA_ENCRYPTION_KEY")):
        generated.append("DATA_ENCRYPTION_KEY")
    try:
        access_expiry = int(configured.get("ACCESS_TOKEN_EXPIRE_MINUTES") or 15)
    except (TypeError, ValueError):
        access_expiry = 15
    if access_expiry > 30 or access_expiry < 1:
        if _set_value(lines, "ACCESS_TOKEN_EXPIRE_MINUTES", "15"):
            generated.append("ACCESS_TOKEN_EXPIRE_MINUTES")
    if not configured.get("REFRESH_TOKEN_EXPIRE_DAYS"):
        if _set_value(lines, "REFRESH_TOKEN_EXPIRE_DAYS", "7"):
            generated.append("REFRESH_TOKEN_EXPIRE_DAYS")

    if generated:
        temporary_path = ENV_PATH.with_name(f"{ENV_PATH.name}.{uuid.uuid4().hex}.tmp")
        try:
            temporary_path.write_text("\n".join(lines).rstrip() + "\n", encoding="utf-8")
            if os.name != "nt":
                temporary_path.chmod(0o600)
            os.replace(temporary_path, ENV_PATH)
            if os.name != "nt":
                ENV_PATH.chmod(0o600)
        finally:
            if temporary_path.exists():
                temporary_path.unlink()
        print("Generated missing local secret configuration for: " + ", ".join(generated))
    else:
        print("Required local secrets are already configured; no values were displayed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
