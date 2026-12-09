import asyncio
import unittest
from unittest.mock import AsyncMock, MagicMock, patch

from app.routers.risk import list_alerts


class RiskAlertCurrencyTests(unittest.TestCase):
    def test_list_fills_legacy_alert_currency_from_owned_transaction(self):
        alert_cursor = MagicMock()
        alert_cursor.sort.return_value = alert_cursor
        alert_cursor.skip.return_value = alert_cursor
        alert_cursor.limit.return_value = alert_cursor
        alert_cursor.to_list = AsyncMock(return_value=[
            {"alert_id": "ALT-USD", "transaction_id": "TX-USD", "user_id": "user-1"},
            {"alert_id": "ALT-OLD", "transaction_id": "TX-OLD", "user_id": "user-1"},
        ])

        transaction_cursor = MagicMock()
        transaction_cursor.to_list = AsyncMock(return_value=[
            {"transaction_id": "TX-USD", "currency": "USD", "user_id": "user-1"},
        ])

        database = MagicMock()
        database.risk_alerts.find.return_value = alert_cursor
        database.risk_alerts.count_documents = AsyncMock(return_value=2)
        database.transactions.find.return_value = transaction_cursor

        with patch("app.routers.risk.get_database", return_value=database):
            result = asyncio.run(list_alerts(current_user={"_id": "user-1"}))

        self.assertEqual(
            {alert["transaction_id"]: alert["currency"] for alert in result["alerts"]},
            {"TX-USD": "USD", "TX-OLD": "INR"},
        )
        database.transactions.find.assert_called_once_with({
            "user_id": "user-1",
            "transaction_id": {"$in": ["TX-USD", "TX-OLD"]},
        })


if __name__ == "__main__":
    unittest.main()
