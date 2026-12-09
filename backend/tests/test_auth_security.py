import asyncio
import unittest
from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from jose import jwt

from app.config import settings
from app.routers import auth as auth_router
from app.services.auth_service import create_access_token, create_auth_session, get_current_user, get_password_hash


class MemoryCollection:
    def __init__(self):
        self.documents = []

    def _matches(self, document, query):
        for key, expected in query.items():
            actual = document.get(key)
            if isinstance(expected, dict) and "$gt" in expected:
                if actual is None or actual <= expected["$gt"]:
                    return False
            elif actual != expected:
                return False
        return True

    async def find_one(self, query):
        return next((doc.copy() for doc in self.documents if self._matches(doc, query)), None)

    async def insert_one(self, document):
        stored = document.copy()
        stored.setdefault("_id", f"row-{len(self.documents) + 1}")
        self.documents.append(stored)
        return SimpleNamespace(inserted_id=stored["_id"])

    async def update_one(self, query, update):
        for document in self.documents:
            if self._matches(document, query):
                document.update(update.get("$set", update))
                return SimpleNamespace(modified_count=1)
        return SimpleNamespace(modified_count=0)

    async def delete_one(self, query):
        for index, document in enumerate(self.documents):
            if self._matches(document, query):
                del self.documents[index]
                return SimpleNamespace(deleted_count=1)
        return SimpleNamespace(deleted_count=0)

    async def count_documents(self, query):
        return sum(1 for document in self.documents if self._matches(document, query))


class MemoryDatabase:
    def __init__(self):
        self.users = MemoryCollection()
        self.auth_sessions = MemoryCollection()
        self.login_attempts = MemoryCollection()
        self.audit_logs = MemoryCollection()


class AuthenticationSecurityTests(unittest.TestCase):
    def setUp(self):
        self.database = MemoryDatabase()
        self.app = FastAPI()
        self.app.include_router(auth_router.router, prefix="/api")

        @self.app.get("/private")
        async def private_route(current_user=Depends(get_current_user)):
            return {"user_id": current_user["_id"]}

        self.patches = [
            patch("app.routers.auth.get_database", return_value=self.database),
            patch("app.services.auth_service.get_database", return_value=self.database),
            patch("app.services.audit_service.get_database", return_value=self.database),
        ]
        for patcher in self.patches:
            patcher.start()
        self.client = TestClient(self.app)

    def tearDown(self):
        self.client.close()
        for patcher in reversed(self.patches):
            patcher.stop()

    def _register(self, email="analyst@example.test"):
        response = self.client.post("/api/auth/register", json={
            "email": email,
            "full_name": "Test Analyst",
            "password": "Strong-Test-Password-91",
        })
        self.assertEqual(response.status_code, 200)
        return response

    def test_registration_hashes_password_and_sets_http_only_refresh_cookie(self):
        response = self._register()
        user = self.database.users.documents[0]
        cookie = response.headers["set-cookie"].lower()

        self.assertNotEqual(user["hashed_password"], "Strong-Test-Password-91")
        self.assertTrue(user["hashed_password"].startswith("$2"))
        self.assertNotIn("hashed_password", response.json()["user"])
        self.assertIn("httponly", cookie)
        self.assertIn("samesite=strict", cookie)
        self.assertIn("path=/api/auth", cookie)
        self.assertIn("access_token", response.json())

    def test_invalid_credentials_are_rejected_and_repeated_failures_are_limited(self):
        self._register()
        body = {"email": "analyst@example.test", "password": "incorrect-password"}

        for _ in range(5):
            response = self.client.post("/api/auth/login", json=body)
            self.assertEqual(response.status_code, 401)

        limited = self.client.post("/api/auth/login", json=body)
        self.assertEqual(limited.status_code, 429)
        self.assertNotIn("incorrect-password", limited.text)

    def test_refresh_rotates_cookie_and_logout_invalidates_access_token(self):
        registered = self._register()
        old_refresh = self.client.cookies.get("finrisk_refresh")
        self.assertIsNotNone(old_refresh)
        headers = {"Origin": "http://localhost:5173"}

        refreshed = self.client.post("/api/auth/refresh", headers=headers)
        self.assertEqual(refreshed.status_code, 200)
        new_refresh = self.client.cookies.get("finrisk_refresh")
        self.assertNotEqual(old_refresh, new_refresh)

        access_token = refreshed.json()["access_token"]
        private_headers = {"Authorization": f"Bearer {access_token}"}
        self.assertEqual(self.client.get("/private", headers=private_headers).status_code, 200)
        logged_out = self.client.post("/api/auth/logout", headers=private_headers)
        self.assertEqual(logged_out.status_code, 200)
        self.assertEqual(self.client.get("/private", headers=private_headers).status_code, 401)

        self.client.cookies.set("finrisk_refresh", new_refresh, path="/api/auth")
        self.assertEqual(
            self.client.post("/api/auth/refresh", headers=headers).status_code,
            401,
        )
        self.assertEqual(registered.status_code, 200)

    def test_expired_and_unsigned_tokens_are_rejected(self):
        registration = self._register()
        user_id = registration.json()["user"]["id"]
        user = self.database.users.documents[0]
        session_access_token, _ = asyncio.run(create_auth_session(user))
        session_id = jwt.decode(session_access_token, settings.JWT_SECRET_KEY, algorithms=["HS256"])["sid"]
        expired_token = create_access_token(
            {"sub": user_id, "sid": session_id},
            expires_delta=timedelta(seconds=-1),
        )

        for token in (expired_token, "not-a-signed-jwt"):
            response = self.client.get("/private", headers={"Authorization": f"Bearer {token}"})
            self.assertEqual(response.status_code, 401)

    def test_refresh_rejects_untrusted_origins(self):
        self._register()

        response = self.client.post(
            "/api/auth/refresh",
            headers={"Origin": "https://attacker.example"},
        )

        self.assertEqual(response.status_code, 403)

    def test_browser_login_rejects_untrusted_origin(self):
        response = self.client.post(
            "/api/auth/login",
            json={"email": "analyst@example.test", "password": "untrusted"},
            headers={"Origin": "https://attacker.example"},
        )

        self.assertEqual(response.status_code, 403)


if __name__ == "__main__":
    unittest.main()
