import asyncio
import csv
import unittest
from pathlib import Path
from unittest.mock import patch

from app.routers.dashboard import get_dashboard_charts
from app.services.risk_engine import RiskRuleEngine


class Cursor:
    def __init__(self, rows):
        self.rows = rows

    def sort(self, field, direction=1):
        self.rows.sort(key=lambda row: row.get(field, ""), reverse=direction < 0)
        return self

    async def to_list(self, length=None):
        return self.rows[:length] if length is not None else list(self.rows)


class Collection:
    def __init__(self, rows):
        self.rows = rows

    def find(self, query=None):
        query = query or {}

        def matches(row, key, expected):
            if key == "$or":
                return any(all(matches(row, child_key, child_value) for child_key, child_value in clause.items()) for clause in expected)
            actual = row.get(key)
            if isinstance(expected, dict):
                for operator, value in expected.items():
                    if operator == "$gte" and not (actual is not None and actual >= value): return False
                    if operator == "$lte" and not (actual is not None and actual <= value): return False
                    if operator == "$ne" and actual == value: return False
                    if operator == "$in" and actual not in value: return False
                return True
            return actual == expected

        return Cursor([row for row in self.rows if all(matches(row, key, value) for key, value in query.items())])


class DashboardAccountChartTests(unittest.TestCase):
    def test_sample_130_accounts_counts_amounts_and_engine_risk_are_user_scoped(self):
        async def scenario():
            path = Path(__file__).resolve().parents[1] / "sample_data" / "sample_transactions.csv"
            with path.open(newline="", encoding="utf-8-sig") as source:
                sample = list(csv.DictReader(source))
            self.assertEqual(len(sample), 130)
            user_id = "chart-user"
            transactions = []
            for row in sample:
                row.update({"user_id": user_id, "amount": float(row["amount"]), "currency": "INR"})
                transactions.append(row)
            # A deliberately extreme second user's record must never enter any account chart.
            transactions.append({"user_id": "other-user", "transaction_id": "PRIVATE-1", "account_id": "PRIVATE-ACCOUNT", "transaction_date": "2026-10-01 12:00:00", "amount": 999999.0, "currency": "USD", "merchant": "Private", "location": "Private", "description": "Private record"})
            rules = [
                {"rule_id": "RULE-HIGH-AMOUNT", "weight": 25, "is_enabled": True, "parameters": {"high_amount_threshold": 50000.0}},
                {"rule_id": "RULE-RAPID-SUCCESSION", "weight": 30, "is_enabled": True, "parameters": {"rapid_window_minutes": 15, "rapid_count_threshold": 3}},
                {"rule_id": "RULE-REPEATED-TXN", "weight": 20, "is_enabled": True, "parameters": {"repeated_window_hours": 24}},
                {"rule_id": "RULE-UNUSUAL-TIMING", "weight": 15, "is_enabled": True, "parameters": {"timing_start_hour": 23, "timing_end_hour": 5}},
                {"rule_id": "RULE-FREQUENT-TRANSFERS", "weight": 15, "is_enabled": True, "parameters": {"daily_velocity_threshold": 4}},
                {"rule_id": "RULE-DATA-INCONSISTENCY", "weight": 10, "is_enabled": True, "parameters": {}},
            ]

            Database = type("Database", (), {"transactions": Collection(transactions), "risk_alerts": Collection([])})

            engine = RiskRuleEngine(Database())
            sample_txns = [row for row in transactions if row["user_id"] == user_id]
            expected_by_account = {}
            for row in sample_txns:
                result = await engine.evaluate_transaction(row, user_id, rules)
                row["risk_score"] = result["risk_score"]
                row["risk_category"] = result["risk_category"]
                account = expected_by_account.setdefault(row["account_id"], {"count": 0, "amount": 0.0, "low": 0, "medium": 0, "high": 0})
                account["count"] += 1
                account["amount"] += row["amount"]
                account[result["risk_category"].lower()] += 1

            Database.transactions = Collection(transactions)
            with patch("app.routers.dashboard.get_database", return_value=Database()):
                charts = await get_dashboard_charts(start_date=None, end_date=None, current_user={"_id": user_id})
                filtered = await get_dashboard_charts(start_date="2026-10-02", end_date="2026-10-03", current_user={"_id": user_id})

            self.assertEqual(len(charts.accounts), 8)
            self.assertEqual(sum(item["count"] for item in charts.account_transaction_volume), 130)
            self.assertNotIn("PRIVATE-ACCOUNT", {item["account_id"] for item in charts.accounts})
            self.assertNotIn("PRIVATE-ACCOUNT", {item["account_id"] for item in charts.account_transaction_volume})
            volume = {item["account_id"]: item["count"] for item in charts.account_transaction_volume}
            amounts = {item["account_id"]: item["total_amount"] for item in charts.account_amount_comparison}
            risks = {item["account_id"]: item for item in charts.account_risk_distribution}
            for account_id, expected in expected_by_account.items():
                self.assertEqual(volume[account_id], expected["count"])
                self.assertAlmostEqual(amounts[account_id], round(expected["amount"], 2))
                for category in ("low", "medium", "high"):
                    self.assertEqual(risks[account_id][category], expected[category])
            self.assertEqual(sum(item["count"] for item in filtered.account_transaction_volume), sum(1 for row in sample_txns if "2026-10-02" <= row["transaction_date"][:10] <= "2026-10-03"))

        asyncio.run(scenario())

    def test_amounts_remain_separate_by_currency(self):
        async def scenario():
            rows = [
                {"user_id": "u", "account_id": "A", "transaction_date": "2026-01-01 10:00:00", "amount": 10, "currency": "INR", "risk_score": 5, "risk_category": "Low"},
                {"user_id": "u", "account_id": "A", "transaction_date": "2026-01-02 10:00:00", "amount": 20, "currency": "USD", "risk_score": 45, "risk_category": "Medium"},
            ]

            Database = type("Database", (), {"transactions": Collection(rows), "risk_alerts": Collection([])})

            with patch("app.routers.dashboard.get_database", return_value=Database()):
                charts = await get_dashboard_charts(start_date=None, end_date=None, current_user={"_id": "u"})
            self.assertEqual({row["currency"]: row["total_amount"] for row in charts.account_amount_comparison}, {"INR": 10, "USD": 20})

        asyncio.run(scenario())


if __name__ == "__main__":
    unittest.main()
