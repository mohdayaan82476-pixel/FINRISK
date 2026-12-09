import base64
import secrets
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from pydantic import ValidationError

from app.config import Settings, settings
from app.database import _mongo_tls_options


class DatabaseSecurityTests(unittest.TestCase):
    def test_remote_mongodb_uses_validated_tls_by_default(self):
        with (
            patch.object(settings, "MONGODB_URI", "mongodb://mongo.example:27017/finrisk"),
            patch.object(settings, "MONGODB_TLS", None),
            patch.object(settings, "MONGODB_TLS_CA_FILE", None),
        ):
            options = _mongo_tls_options()

        self.assertIs(options["tls"], True)
        self.assertIs(options["tlsAllowInvalidCertificates"], False)
        self.assertIs(options["tlsAllowInvalidHostnames"], False)

    def test_local_development_mongodb_keeps_optional_tls_disabled(self):
        with (
            patch.object(settings, "MONGODB_URI", "mongodb://localhost:27017"),
            patch.object(settings, "MONGODB_TLS", None),
            patch.object(settings, "MONGODB_TLS_CA_FILE", None),
        ):
            self.assertEqual(_mongo_tls_options(), {})

    def test_production_requires_explicit_remote_mongodb_tls(self):
        encryption_key = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode("ascii")
        with self.assertRaises(ValidationError):
            Settings(
                _env_file=None,
                APP_ENV="production",
                JWT_SECRET_KEY=secrets.token_urlsafe(48),
                DATA_ENCRYPTION_KEY=encryption_key,
                MONGODB_URI="mongodb://mongo.example:27017/finrisk",
                MONGODB_TLS=None,
                COOKIE_SECURE=True,
                CORS_ORIGINS="https://finrisk.example",
            )

    def test_configured_private_ca_is_passed_to_mongodb_client(self):
        with tempfile.TemporaryDirectory() as directory:
            ca_file = Path(directory) / "ca.pem"
            ca_file.write_text("test certificate path", encoding="utf-8")
            with (
                patch.object(settings, "MONGODB_URI", "mongodb://mongo.example:27017/finrisk"),
                patch.object(settings, "MONGODB_TLS", True),
                patch.object(settings, "MONGODB_TLS_CA_FILE", ca_file),
            ):
                options = _mongo_tls_options()

        self.assertEqual(options["tlsCAFile"], str(ca_file))
        self.assertIs(options["tlsAllowInvalidCertificates"], False)


if __name__ == "__main__":
    unittest.main()
