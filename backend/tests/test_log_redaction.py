import logging
import unittest

from app.main import AccessLogQueryRedactionFilter


class AccessLogRedactionTests(unittest.TestCase):
    def test_access_log_query_parameters_are_removed(self):
        record = logging.LogRecord(
            name="uvicorn.access",
            level=logging.INFO,
            pathname="",
            lineno=0,
            msg='%s - "%s %s HTTP/%s" %d',
            args=("127.0.0.1", "GET", "/transactions/?search=account-sensitive", "1.1", 200),
            exc_info=None,
        )

        self.assertTrue(AccessLogQueryRedactionFilter().filter(record))
        self.assertNotIn("account-sensitive", record.getMessage())
        self.assertIn("/transactions/", record.getMessage())


if __name__ == "__main__":
    unittest.main()
