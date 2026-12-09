import contextlib
import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from dotenv import dotenv_values

from scripts import setup_local_secrets


class LocalSecretSetupTests(unittest.TestCase):
    def test_setup_generates_missing_secrets_without_printing_values(self):
        with tempfile.TemporaryDirectory() as directory:
            backend_dir = Path(directory)
            env_path = backend_dir / ".env"
            example_path = backend_dir / ".env.example"
            example_path.write_text(
                "JWT_SECRET_KEY=\nDATA_ENCRYPTION_KEY=\nACCESS_TOKEN_EXPIRE_MINUTES=1440\n",
                encoding="utf-8",
            )
            output = io.StringIO()
            with (
                patch.object(setup_local_secrets, "BACKEND_DIR", backend_dir),
                patch.object(setup_local_secrets, "ENV_PATH", env_path),
                contextlib.redirect_stdout(output),
            ):
                self.assertEqual(setup_local_secrets.main(), 0)

            secrets = dotenv_values(env_path)
            self.assertGreaterEqual(len(secrets["JWT_SECRET_KEY"].encode("utf-8")), 32)
            self.assertEqual(len(secrets["DATA_ENCRYPTION_KEY"]), 44)
            self.assertEqual(secrets["ACCESS_TOKEN_EXPIRE_MINUTES"], "15")
            self.assertNotIn(secrets["JWT_SECRET_KEY"], output.getvalue())
            self.assertNotIn(secrets["DATA_ENCRYPTION_KEY"], output.getvalue())

            original_content = env_path.read_text(encoding="utf-8")
            with (
                patch.object(setup_local_secrets, "BACKEND_DIR", backend_dir),
                patch.object(setup_local_secrets, "ENV_PATH", env_path),
                contextlib.redirect_stdout(io.StringIO()),
            ):
                setup_local_secrets.main()
            self.assertEqual(env_path.read_text(encoding="utf-8"), original_content)


if __name__ == "__main__":
    unittest.main()
