import unittest
import asyncio
from unittest.mock import AsyncMock, MagicMock

from fastapi import HTTPException

from app.schemas.schemas import TransactionCreate
from app.services.risk_engine import RiskRuleEngine
from app.services.transaction_service import TransactionService


class CsvTransactionValidationTests(unittest.TestCase):
    def setUp(self):
        self.service = object.__new__(TransactionService)

    def test_bom_and_optional_transaction_fields_are_preserved(self):
        content = (
            "\ufefftransaction_id,customer_id,account_id,transaction_date,amount,currency,"
            "transaction_type,merchant,beneficiary_id,location,channel,transaction_status,description\n"
            "TX-1,CUST-1,ACC-1,2026-11-20 09:00:00,125.50,usd,debit,Merchant,BEN-1,Delhi,online,Successful,Invoice"
        )

        valid, errors, count = self.service.validate_and_parse_csv(content, set())

        self.assertEqual((count, len(valid), len(errors)), (1, 1, 0))
        self.assertEqual(
            {key: valid[0][key] for key in (
                "customer_id", "currency", "beneficiary_id", "channel", "transaction_status"
            )},
            {
                "customer_id": "CUST-1",
                "currency": "USD",
                "beneficiary_id": "BEN-1",
                "channel": "online",
                "transaction_status": "successful",
            },
        )

    def test_existing_minimal_csv_schema_remains_supported(self):
        content = (
            "transaction_id,account_id,transaction_date,amount,transaction_type\n"
            "TX-2,ACC-1,2026-11-20,25.00,credit"
        )

        valid, errors, count = self.service.validate_and_parse_csv(content, set())

        self.assertEqual((count, len(valid), len(errors)), (1, 1, 0))
        self.assertNotIn("currency", valid[0])
        self.assertEqual(valid[0]["transaction_type"], "credit")

    def test_header_only_csv_is_rejected(self):
        with self.assertRaises(HTTPException) as raised:
            self.service.validate_and_parse_csv(
                "transaction_id,account_id,transaction_date,amount,transaction_type\n",
                set(),
            )

        self.assertEqual(raised.exception.status_code, 400)
        self.assertIn("no transaction rows", raised.exception.detail)

    def test_invalid_optional_currency_is_reported_for_its_row(self):
        content = (
            "transaction_id,account_id,transaction_date,amount,currency,transaction_type\n"
            "TX-3,ACC-1,2026-11-20,25.00,US,debit"
        )

        valid, errors, count = self.service.validate_and_parse_csv(content, set())

        self.assertEqual((count, len(valid), len(errors)), (1, 0, 1))
        self.assertEqual(errors[0]["field"], "currency")

    def test_manual_transaction_rejects_non_finite_amounts_and_normalizes_currency(self):
        for amount in (float("nan"), float("inf")):
            with self.assertRaises(ValueError):
                TransactionCreate(
                    transaction_id="TX-4",
                    account_id="ACC-1",
                    transaction_date="2026-11-20",
                    amount=amount,
                    transaction_type="debit",
                    description="Test transaction",
                )

        transaction = TransactionCreate(
            transaction_id="TX-5",
            account_id="ACC-1",
            transaction_date="2026-11-20",
            amount=10,
            currency="usd",
            transaction_type="debit",
            transaction_status=" Successful ",
            description="Test transaction",
        )
        self.assertEqual(transaction.currency, "USD")
        self.assertEqual(transaction.transaction_status, "successful")

    def test_high_amount_rule_does_not_compare_foreign_currency_to_inr_threshold(self):
        engine = RiskRuleEngine(db=object())
        rule = {
            "rule_id": "RULE-HIGH-AMOUNT",
            "name": "High Transaction Amount",
            "weight": 25,
            "parameters": {"high_amount_threshold": 50000.0},
            "is_enabled": True,
        }

        inr_result = asyncio.run(engine.evaluate_transaction(
            {"transaction_id": "TX-INR", "amount": 60000, "currency": "INR"},
            "user-1",
            [rule],
        ))
        usd_result = asyncio.run(engine.evaluate_transaction(
            {"transaction_id": "TX-USD", "amount": 60000, "currency": "USD"},
            "user-1",
            [rule],
        ))

        self.assertEqual(inr_result["risk_score"], 25)
        self.assertEqual(usd_result["risk_score"], 0)

    def test_high_amount_rule_accepts_currency_specific_configured_threshold(self):
        engine = RiskRuleEngine(db=object())
        rule = {
            "rule_id": "RULE-HIGH-AMOUNT",
            "name": "High Transaction Amount",
            "weight": 25,
            "parameters": {"thresholds_by_currency": {"USD": 1000}},
            "is_enabled": True,
        }
        result = asyncio.run(engine.evaluate_transaction(
            {"transaction_id": "TX-USD", "amount": 1200, "currency": "USD"},
            "user-1",
            [rule],
        ))

        self.assertEqual(result["risk_score"], 25)
        self.assertIn("USD", result["triggered_rules"][0]["description"])

    def test_persisted_alert_preserves_transaction_currency(self):
        database = MagicMock()
        database.risk_rules.find.return_value.to_list = AsyncMock(return_value=[{
            "rule_id": "RULE-HIGH-AMOUNT",
            "name": "High Transaction Amount",
            "weight": 25,
            "parameters": {"thresholds_by_currency": {"USD": 1000}},
            "is_enabled": True,
        }])
        database.transactions.find.return_value.to_list = AsyncMock(return_value=[{
            "user_id": "user-1",
            "transaction_id": "TX-USD",
            "account_id": "ACC-1",
            "transaction_date": "2026-11-20 09:00:00",
            "amount": 1200,
            "currency": "USD",
        }])
        database.transactions.update_one = AsyncMock()
        database.risk_alerts.find_one = AsyncMock(return_value=None)
        database.risk_alerts.insert_one = AsyncMock()

        asyncio.run(RiskRuleEngine(database).analyze_user_transactions("user-1"))

        alert = database.risk_alerts.insert_one.await_args.args[0]
        self.assertEqual(alert["currency"], "USD")


if __name__ == "__main__":
    unittest.main()
