import asyncio
import unittest
from unittest.mock import AsyncMock, patch

from app.services.rag_service import RAGService, detect_intent, small_talk_reply


class IntentRoutingTests(unittest.TestCase):
    def test_requested_prompt_categories_route_without_document_search_leakage(self):
        cases = {
            "Hi": "small_talk",
            "How are you?": "small_talk",
            "How are you doing?": "small_talk",
            "What can you do?": "finrisk_features",
            "Tell me a joke.": "small_talk",
            "What is FinRisk AI?": "finrisk_features",
            "What is AML?": "financial_knowledge",
            "Explain the Rule Engine.": "finrisk_features",
            "How is the risk score calculated?": "finrisk_features",
            "Analyze my transactions.": "transaction",
            "Analyze my transctions.": "transaction",
            "Why is TXN1001 high risk?": "transaction",
            "Summarize my uploaded PDF.": "document",
            "Explain my latest investigation.": "investigation",
            "What is the weather today?": "out_of_scope",
            "Thank you": "small_talk",
        }
        for prompt, expected in cases.items():
            with self.subTest(prompt=prompt):
                self.assertEqual(detect_intent(prompt), expected)

    def test_small_talk_responses_do_not_require_financial_retrieval(self):
        self.assertIn("Welcome to FinRisk AI", small_talk_reply("Hi"))
        self.assertIn("You're welcome", small_talk_reply("Thank you"))


class AsyncCursor:
    def __init__(self, rows):
        self.rows = list(rows)

    def sort(self, *_args):
        return self

    async def to_list(self, length=None):
        return self.rows if length is None else self.rows[:length]


class MemoryChatHistory:
    def __init__(self):
        self.rows = []

    def find(self, query):
        return AsyncCursor([row for row in self.rows if row.get("user_id") == query.get("user_id") and row.get("conversation_id") == query.get("conversation_id")])

    async def insert_one(self, row):
        self.rows.append(dict(row))


class AssistantMemoryTests(unittest.TestCase):
    def test_conversation_memory_is_scoped_and_saved_with_conversation(self):
        class Database:
            chat_history = MemoryChatHistory()

        service = RAGService()
        service._generate_text = AsyncMock(return_value="There is one account-scoped record.")
        async def scenario():
            with patch("app.services.rag_service.get_database", return_value=Database):
                first = await service.generate_response("What is FinRisk AI?", "user-a", conversation_id="chat-a")
                second = await service.generate_response("Can you explain that more?", "user-a", conversation_id="chat-a")
                return first, second

        first, second = asyncio.run(scenario())
        self.assertEqual(first["conversation_id"], "chat-a")
        self.assertEqual(second["conversation_id"], "chat-a")
        prompt = service._generate_text.await_args.args[0]
        self.assertIn("What is FinRisk AI?", prompt)
        self.assertEqual(len(Database.chat_history.rows), 4)
        self.assertTrue(all(row["user_id"] == "user-a" for row in Database.chat_history.rows))

    def test_generate_text_falls_back_when_primary_model_fails(self):
        service = RAGService()
        calls = []

        class FakeModels:
            async def generate_content(self, *, model, contents, config):
                calls.append(model)
                if model == "gemini-3.8-flash":
                    raise RuntimeError("503 UNAVAILABLE")
                return type("Response", (), {"text": "Fallback response"})()

        fake_client = type("Client", (), {"aio": type("Aio", (), {"models": FakeModels()})()})()
        with patch("app.services.rag_service.settings.GEMINI_API_KEY", "test-key"), \
             patch("app.services.rag_service.settings.GEMINI_MODEL", "gemini-3.8-flash"), \
             patch("app.services.rag_service._genai_client", fake_client):
            reply = asyncio.run(service._generate_text("how can i know there is risk"))

        self.assertEqual(reply, "Fallback response")
        self.assertEqual(calls, ["gemini-3.8-flash", "gemini-3.1-flash-lite"])


if __name__ == "__main__":
    unittest.main()
