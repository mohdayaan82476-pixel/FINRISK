import asyncio
import unittest
from unittest.mock import patch

from app.config import settings
from app.routers.assistant import assistant_status


class AssistantStatusTests(unittest.TestCase):
    def test_assistant_status_reflects_gemini_api_key_presence(self):
        with patch.object(settings, "GEMINI_API_KEY", ""), patch.object(settings, "QWEN_API_KEY", None):
            res_empty = asyncio.run(assistant_status({"_id": "USR-1"}))
        self.assertFalse(res_empty["gemini_configured"])
        self.assertEqual(res_empty["mode"], "fallback")

        with patch.object(settings, "GEMINI_API_KEY", "test-key-value"), patch.object(settings, "QWEN_API_KEY", None):
            res_set = asyncio.run(assistant_status({"_id": "USR-1"}))
        self.assertTrue(res_set["gemini_configured"])
        self.assertEqual(res_set["mode"], "live_gemini")

    def test_assistant_status_reflects_dual_model_mode(self):
        with patch.object(settings, "GEMINI_API_KEY", "test-gemini"), patch.object(settings, "QWEN_API_KEY", "test-qwen"):
            res_dual = asyncio.run(assistant_status({"_id": "USR-1"}))
        self.assertTrue(res_dual["gemini_configured"])
        self.assertTrue(res_dual["qwen_configured"])
        self.assertEqual(res_dual["mode"], "dual_fast")
        self.assertIn("auto", res_dual["available_providers"])


if __name__ == "__main__":
    unittest.main()
