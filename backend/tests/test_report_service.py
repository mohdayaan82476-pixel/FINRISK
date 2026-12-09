import re
import unittest

import pymupdf

from app.services.report_service import ReportService


class ReportServiceTests(unittest.TestCase):
    def test_inr_amounts_and_risk_explanations_are_readable_in_pdf(self):
        report = ReportService.generate_investigation_pdf(
            {
                "investigation_id": "INV-REPORT-1",
                "transaction_id": "TX-REPORT-1",
                "status": "Resolved",
                "notes": "Reviewed source transaction.",
                "history": [{
                    "timestamp": "2026-11-20 12:00:00",
                    "changes": {"status": {"from": "Under Investigation", "to": "Resolved"}},
                }],
            },
            {
                "transaction_id": "TX-REPORT-1",
                "account_id": "ACC-REPORT-1",
                "transaction_date": "2026-11-20 23:30:00",
                "amount": 75000,
                "currency": "INR",
                "transaction_type": "debit",
            },
            {
                "risk_score": 40,
                "risk_category": "Medium",
                "triggered_rules": [{
                    "rule_id": "RULE-HIGH-AMOUNT",
                    "rule_name": "High Transaction Amount",
                    "weight": 25,
                    "description": "Transaction amount of ₹75,000.00 exceeds threshold of ₹50,000.00.",
                }],
            },
        )

        with pymupdf.open(stream=report.getvalue(), filetype="pdf") as document:
            text = re.sub(r"\s+", " ", "\n".join(page.get_text() for page in document))

        self.assertIn("INR 75,000.00", text)
        self.assertIn("INR 75,000.00 exceeds threshold of INR 50,000.00", text)
        self.assertIn("Status changed from Under Investigation to Resolved.", text)
        self.assertNotIn("\ufffd", text)


if __name__ == "__main__":
    unittest.main()
