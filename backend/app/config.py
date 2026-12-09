import base64
import hashlib
import os
from pathlib import Path
from typing import Optional
from urllib.parse import parse_qs, urlsplit
from pydantic import ConfigDict, model_validator
from pydantic_settings import BaseSettings

BASE_DIR = Path(__file__).resolve().parent.parent

class Settings(BaseSettings):
    PROJECT_NAME: str = "FinRisk AI"
    VERSION: str = "1.0.0"
    API_PREFIX: str = "/api"
    APP_ENV: str = "development"

    # Security
    JWT_SECRET_KEY: Optional[str] = None
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7
    DATA_ENCRYPTION_KEY: Optional[str] = None
    COOKIE_SECURE: bool = False
    CORS_ORIGINS: str = "http://localhost:5173,http://127.0.0.1:5173"
    BOOTSTRAP_ADMIN_EMAIL: Optional[str] = None
    BOOTSTRAP_ADMIN_PASSWORD: Optional[str] = None

    # Database
    MONGODB_URI: str = "mongodb://localhost:27017"
    MONGODB_DB_NAME: str = "finrisk_ai"
    MONGODB_TLS: Optional[bool] = None
    MONGODB_TLS_CA_FILE: Optional[Path] = None

    # Gemini AI
    GEMINI_API_KEY: str = ""
    GEMINI_MODEL: str = "gemini-3.5-flash-lite"

    # Qwen AI (Groq, DashScope, OpenRouter, Ollama)
    QWEN_API_KEY: Optional[str] = None
    QWEN_BASE_URL: str = "https://api.groq.com/openai/v1"
    QWEN_MODEL: str = "qwen/qwen3.8-27b"

    # AI Provider: "auto" (race both for ultra-speed), "qwen", "gemini"
    AI_PROVIDER: str = "auto"

    # Storage Directories
    STORAGE_DIR: Path = BASE_DIR / "storage"
    UPLOAD_DIR: Path = BASE_DIR / "storage" / "uploads"
    FAISS_DIR: Path = BASE_DIR / "storage" / "faiss_indexes"
    SAMPLE_DATA_DIR: Path = BASE_DIR / "sample_data"

    model_config = ConfigDict(
        env_file=str(BASE_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @model_validator(mode="after")
    def validate_runtime_configuration(self):
        if not self.QWEN_API_KEY:
            env_qwen = os.environ.get("QWEN_API_KEY") or os.environ.get("GROQ_API_KEY")
            if env_qwen:
                self.QWEN_API_KEY = env_qwen.strip()
        production = self.APP_ENV.strip().lower() == "production"
        if not self.JWT_SECRET_KEY:
            raise ValueError("JWT_SECRET_KEY is required. Run scripts/setup_local_secrets.py for local development.")
        if hashlib.sha256(self.JWT_SECRET_KEY.encode("utf-8")).hexdigest() == "2ad95fd5812c53862bb4ead4a915b2f94148952a89a52e8503d7157270bdd1f1":
            raise ValueError("JWT_SECRET_KEY matches a retired insecure value. Run scripts/setup_local_secrets.py.")
        elif len(self.JWT_SECRET_KEY.encode("utf-8")) < 32:
            raise ValueError("JWT_SECRET_KEY must contain at least 32 bytes.")
        if self.JWT_ALGORITHM != "HS256":
            raise ValueError("JWT_ALGORITHM must be HS256.")
        if not 1 <= self.ACCESS_TOKEN_EXPIRE_MINUTES <= 30:
            raise ValueError("ACCESS_TOKEN_EXPIRE_MINUTES must be between 1 and 30.")
        if self.REFRESH_TOKEN_EXPIRE_DAYS < 1:
            raise ValueError("REFRESH_TOKEN_EXPIRE_DAYS must be positive.")

        if not self.DATA_ENCRYPTION_KEY:
            raise ValueError("DATA_ENCRYPTION_KEY is required. Run scripts/setup_local_secrets.py.")
        try:
            encoded_key = self.DATA_ENCRYPTION_KEY.encode("ascii")
            padded_key = encoded_key + b"=" * (-len(encoded_key) % 4)
            encryption_key = base64.b64decode(padded_key, altchars=b"-_", validate=True)
        except (UnicodeEncodeError, ValueError) as error:
            raise ValueError("DATA_ENCRYPTION_KEY must be a URL-safe base64-encoded AES-256 key.") from error
        if len(encryption_key) != 32:
            raise ValueError("DATA_ENCRYPTION_KEY must decode to exactly 32 bytes.")

        mongo_uri = urlsplit(self.MONGODB_URI)
        mongo_host = (mongo_uri.hostname or "").lower()
        local_mongo = mongo_host in {"localhost", "127.0.0.1", "::1"}
        mongo_options = {
            key.lower(): value[-1].lower()
            for key, value in parse_qs(mongo_uri.query).items()
            if value
        }
        explicit_tls_disabled = mongo_options.get("tls") == "false" or mongo_options.get("ssl") == "false"
        if production and local_mongo:
            raise ValueError("MONGODB_URI must point to the configured production database.")
        if not local_mongo and explicit_tls_disabled:
            raise ValueError("TLS cannot be disabled for a remote MongoDB connection.")
        if not local_mongo and self.MONGODB_TLS is False:
            raise ValueError("MONGODB_TLS cannot be disabled for a remote MongoDB connection.")
        if self.MONGODB_TLS_CA_FILE and not self.MONGODB_TLS_CA_FILE.is_file():
            raise ValueError("MONGODB_TLS_CA_FILE must point to an existing CA certificate.")

        if production:
            if not local_mongo and self.MONGODB_TLS is not True:
                raise ValueError("MONGODB_TLS=true must be configured for production MongoDB connections.")
            if any(not origin.lower().startswith("https://") for origin in self.allowed_origins):
                raise ValueError("Production CORS_ORIGINS must contain HTTPS origins only.")
            if not self.COOKIE_SECURE:
                raise ValueError("COOKIE_SECURE must be enabled in production.")

        if bool(self.BOOTSTRAP_ADMIN_EMAIL) != bool(self.BOOTSTRAP_ADMIN_PASSWORD):
            raise ValueError("BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD must be configured together.")
        if self.BOOTSTRAP_ADMIN_PASSWORD and len(self.BOOTSTRAP_ADMIN_PASSWORD.encode("utf-8")) < 12:
            raise ValueError("BOOTSTRAP_ADMIN_PASSWORD must contain at least 12 bytes.")
        return self

    @property
    def allowed_origins(self) -> list[str]:
        return [origin.strip().rstrip("/") for origin in self.CORS_ORIGINS.split(",") if origin.strip()]

settings = Settings()

# Ensure directories exist
settings.STORAGE_DIR.mkdir(parents=True, exist_ok=True)
settings.UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
settings.FAISS_DIR.mkdir(parents=True, exist_ok=True)
settings.SAMPLE_DATA_DIR.mkdir(parents=True, exist_ok=True)
