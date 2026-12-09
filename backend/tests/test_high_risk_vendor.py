import asyncio
import unittest

from app.services.risk_engine import RiskRuleEngine


class HighRiskVendorRuleTests(unittest.TestCase):
    def _vendor_rule(self, **overrides):
        rule = {
            "rule_id": "RULE-HIGH-RISK-VENDOR",
            "name": "High-Risk Vendor / Beneficiary Watchlist",
            "weight": 35,
            "is_enabled": True,
            "parameters": {
                "watchlist_vendors": ["Apex Bullion Exchange", "Offshore Shell Holdings"],
                "watchlist_beneficiaries": ["BEN-SANCTION-99"],
            },
        }
        rule.update(overrides)
        return rule

    def test_watchlisted_vendor_triggers_rule_case_insensitively(self):
        engine = RiskRuleEngine(db=object())
        result = asyncio.run(engine.evaluate_transaction(
            {
                "transaction_id": "TX-VENDOR-1",
                "account_id": "ACC-1",
                "amount": 5000.0,
                "currency": "INR",
                "merchant": "apex bullion exchange ltd",
                "location": "Mumbai",
                "description": "Bullion purchase",
            },
            "user-1",
            [self._vendor_rule()],
        ))

        self.assertEqual(result["risk_score"], 35)
        self.assertEqual(result["risk_category"], "Medium")
        self.assertTrue(result["has_alert"])
        self.assertEqual(result["triggered_rules"][0]["rule_id"], "RULE-HIGH-RISK-VENDOR")
        self.assertIn("apex bullion exchange", result["triggered_rules"][0]["description"].lower())

    def test_watchlisted_beneficiary_triggers_rule(self):
        engine = RiskRuleEngine(db=object())
        result = asyncio.run(engine.evaluate_transaction(
            {
                "transaction_id": "TX-BEN-1",
                "account_id": "ACC-1",
                "amount": 1500.0,
                "currency": "INR",
                "merchant": "Trusted Retail",
                "beneficiary_id": "ben-sanction-99",
                "location": "Delhi",
                "description": "Wire transfer",
            },
            "user-1",
            [self._vendor_rule()],
        ))

        self.assertEqual(result["risk_score"], 35)
        self.assertTrue(result["has_alert"])
        self.assertEqual(result["triggered_rules"][0]["rule_id"], "RULE-HIGH-RISK-VENDOR")

    def test_non_watchlisted_vendor_does_not_trigger(self):
        engine = RiskRuleEngine(db=object())
        result = asyncio.run(engine.evaluate_transaction(
            {
                "transaction_id": "TX-CLEAN-1",
                "account_id": "ACC-1",
                "amount": 1500.0,
                "currency": "INR",
                "merchant": "GreenBasket Market",
                "beneficiary_id": "BEN-SAFE-01",
                "location": "Hyderabad",
                "description": "Grocery purchase",
            },
            "user-1",
            [self._vendor_rule()],
        ))

        self.assertEqual(result["risk_score"], 0)
        self.assertEqual(result["risk_category"], "Low")
        self.assertFalse(result["has_alert"])
        self.assertEqual(result["triggered_rules"], [])

    def test_custom_alert_and_high_risk_cutoffs_from_rule_parameters(self):
        engine = RiskRuleEngine(db=object())
        rules = [
            {
                "rule_id": "RULE-HIGH-AMOUNT",
                "name": "High Transaction Amount",
                "weight": 25,
                "is_enabled": True,
                "parameters": {
                    "high_amount_threshold": 50000.0,
                    "alert_score_cutoff": 50,
                    "high_risk_cutoff": 55,
                },
            },
            self._vendor_rule(),
        ]

        # Only amount rule fires (25 pts < alert_score_cutoff 50) -> no alert
        amount_only = asyncio.run(engine.evaluate_transaction(
            {
                "transaction_id": "TX-AMT-ONLY",
                "account_id": "ACC-1",
                "amount": 60000.0,
                "currency": "INR",
                "merchant": "GreenBasket Market",
                "location": "Delhi",
                "description": "Standard purchase",
            },
            "user-1",
            rules,
        ))
        self.assertEqual(amount_only["risk_score"], 25)
        self.assertFalse(amount_only["has_alert"])

        # Amount + Watchlist vendor fires (25 + 35 = 60 >= high_risk_cutoff 55) -> High Risk + alert
        combined = asyncio.run(engine.evaluate_transaction(
            {
                "transaction_id": "TX-COMBO",
                "account_id": "ACC-1",
                "amount": 60000.0,
                "currency": "INR",
                "merchant": "Offshore Shell Holdings",
                "location": "Delhi",
                "description": "Vendor settlement",
            },
            "user-1",
            rules,
        ))
        self.assertEqual(combined["risk_score"], 60)
        self.assertEqual(combined["risk_category"], "High")
        self.assertTrue(combined["has_alert"])


if __name__ == "__main__":
    unittest.main()
