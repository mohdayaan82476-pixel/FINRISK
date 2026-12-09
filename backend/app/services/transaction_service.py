import csv
import io
import logging
import math
import re
from datetime import datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any, Dict, List, Tuple
from fastapi import HTTPException
from pymongo.errors import DuplicateKeyError
from app.config import settings
from app.database import get_database
from app.services.risk_engine import RiskRuleEngine

logger = logging.getLogger("finrisk.transactions")

class TransactionService:
    def __init__(self):
        self.db = get_database()
        self.risk_engine = RiskRuleEngine(self.db)

    def validate_and_parse_csv(
        self,
        content: str,
        existing_txn_ids: set,
    ) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]], int]:
        """
        Parses CSV content, validating every record against strict banking criteria:
        - Rejects zero or negative amounts
        - Validates date formats
        - Prevents duplicate transaction IDs
        - Checks missing required fields
        Returns: (valid_records, validation_errors, total_rows)
        """
        if content.startswith("\ufeff"):
            content = content[1:]
        f = io.StringIO(content)
        reader = csv.DictReader(f)

        if not reader.fieldnames:
            raise HTTPException(status_code=400, detail="The uploaded CSV file is empty or missing headers.")

        # Standardize fieldname matching
        field_map = {}
        for col in reader.fieldnames:
            c = col.strip().lower()
            if c in ("transaction_id", "tx_id", "id", "txn_id"):
                field_map["transaction_id"] = col
            elif c in ("customer_id", "customer", "client_id"):
                field_map["customer_id"] = col
            elif c in ("account_id", "acc_id", "account"):
                field_map["account_id"] = col
            elif c in ("transaction_date", "timestamp", "date", "datetime"):
                field_map["transaction_date"] = col
            elif c in ("amount", "transaction_amount", "value"):
                field_map["amount"] = col
            elif c in ("currency", "currency_code"):
                field_map["currency"] = col
            elif c in ("transaction_type", "type"):
                field_map["transaction_type"] = col
            elif c in ("merchant", "recipient", "payee", "counterparty"):
                field_map["merchant"] = col
            elif c in ("beneficiary_id", "beneficiary", "payee_id"):
                field_map["beneficiary_id"] = col
            elif c in ("location", "city"):
                field_map["location"] = col
            elif c in ("channel", "transaction_channel"):
                field_map["channel"] = col
            elif c in ("transaction_status", "status"):
                field_map["transaction_status"] = col
            elif c in ("description", "desc", "memo", "narration"):
                field_map["description"] = col

        required = ["transaction_id", "account_id", "transaction_date", "amount", "transaction_type"]
        missing_req = [r for r in required if r not in field_map]
        if missing_req:
            raise HTTPException(
                status_code=400,
                detail=f"CSV missing mandatory columns: {', '.join(missing_req)}. Required fields: transaction_id, account_id, amount, transaction_type."
            )

        valid_records = []
        validation_errors = []
        seen_in_batch = set()
        total_rows = 0

        for row_idx, row in enumerate(reader, start=2): # row 1 is header
            total_rows += 1

            def cell(field: str, default: str = "") -> str:
                value = row.get(field, default)
                return value.strip() if isinstance(value, str) else default

            txn_id = cell(field_map["transaction_id"])
            acc_id = cell(field_map["account_id"])
            raw_amt = cell(field_map["amount"])
            raw_date = cell(field_map["transaction_date"])
            txn_type = cell(field_map["transaction_type"]).lower()
            merchant = cell(field_map.get("merchant", ""), "Unknown") or "Unknown"
            location = cell(field_map.get("location", ""), "Online") or "Online"
            desc = cell(field_map.get("description", ""))
            customer_id = cell(field_map.get("customer_id", ""))
            raw_currency = cell(field_map.get("currency", "")).upper()
            beneficiary_id = cell(field_map.get("beneficiary_id", ""))
            channel = cell(field_map.get("channel", ""))
            transaction_status = cell(field_map.get("transaction_status", "")).lower()

            # 1. Check Missing ID or Account
            if not txn_id:
                validation_errors.append({
                    "row": row_idx,
                    "transaction_id": None,
                    "reason": "Missing transaction_id in row.",
                    "field": "transaction_id",
                })
                continue
            if not acc_id:
                validation_errors.append({
                    "row": row_idx,
                    "transaction_id": txn_id,
                    "reason": "Missing account_id.",
                    "field": "account_id",
                })
                continue

            # 2. Check Duplicate ID (in existing DB or duplicate in same batch)
            if txn_id in seen_in_batch or txn_id in existing_txn_ids:
                validation_errors.append({
                    "row": row_idx,
                    "transaction_id": txn_id,
                    "reason": f"Duplicate transaction_id '{txn_id}' already exists in ledger.",
                    "field": "transaction_id",
                })
                continue

            # 3. Check Amount Validation (finite, strictly positive numbers only)
            try:
                if not re.fullmatch(r"[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?", raw_amt):
                    raise InvalidOperation
                decimal_amount = Decimal(raw_amt.replace(",", ""))
                if not decimal_amount.is_finite() or decimal_amount <= 0:
                    validation_errors.append({
                        "row": row_idx,
                        "transaction_id": txn_id,
                        "reason": f"Invalid amount {decimal_amount}: amounts must be finite and strictly positive (> 0.0).",
                        "field": "amount",
                    })
                    continue
                amount = float(decimal_amount)
                if not math.isfinite(amount):
                    raise OverflowError
            except (InvalidOperation, ValueError, TypeError, OverflowError):
                validation_errors.append({
                    "row": row_idx,
                    "transaction_id": txn_id,
                    "reason": f"Invalid amount '{raw_amt}'. Enter a finite positive number.",
                    "field": "amount",
                })
                continue

            # 4. Check Date Validation
            parsed_date_str = None
            for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d", "%d-%m-%Y %H:%M:%S", "%d/%m/%Y %H:%M"):
                try:
                    d = datetime.strptime(raw_date, fmt)
                    parsed_date_str = d.strftime("%Y-%m-%d %H:%M:%S")
                    break
                except ValueError:
                    continue
            if not parsed_date_str:
                validation_errors.append({
                    "row": row_idx,
                    "transaction_id": txn_id,
                    "reason": f"Unrecognized or missing date '{raw_date}'. Expected YYYY-MM-DD HH:MM:SS.",
                    "field": "transaction_date",
                })
                continue

            # 5. Check Transaction Type
            if txn_type not in ("debit", "credit"):
                validation_errors.append({
                    "row": row_idx,
                    "transaction_id": txn_id,
                    "reason": f"Unsupported transaction_type '{txn_type}'. Expected 'debit' or 'credit'.",
                    "field": "transaction_type",
                })
                continue

            if raw_currency and not re.fullmatch(r"[A-Z]{3}", raw_currency):
                validation_errors.append({
                    "row": row_idx,
                    "transaction_id": txn_id,
                    "reason": f"Invalid currency '{raw_currency}'. Use a three-letter currency code.",
                    "field": "currency",
                })
                continue
            if len(channel) > 64:
                validation_errors.append({
                    "row": row_idx,
                    "transaction_id": txn_id,
                    "reason": "Channel must not exceed 64 characters.",
                    "field": "channel",
                })
                continue
            if len(transaction_status) > 32:
                validation_errors.append({
                    "row": row_idx,
                    "transaction_id": txn_id,
                    "reason": "Transaction status must not exceed 32 characters.",
                    "field": "transaction_status",
                })
                continue

            # 6. Description fallback
            if not desc:
                desc = f"{txn_type.capitalize()} transaction at {merchant}"

            record = {
                "_source_row": row_idx,
                "transaction_id": txn_id,
                "account_id": acc_id,
                "transaction_date": parsed_date_str,
                "amount": amount,
                "transaction_type": txn_type,
                "merchant": merchant,
                "location": location,
                "description": desc,
            }
            optional_fields = {
                "customer_id": customer_id,
                "currency": raw_currency,
                "beneficiary_id": beneficiary_id,
                "channel": channel,
                "transaction_status": transaction_status,
            }
            record.update({key: value for key, value in optional_fields.items() if value})
            valid_records.append(record)
            seen_in_batch.add(txn_id)

        if total_rows == 0:
            raise HTTPException(status_code=400, detail="The uploaded CSV contains headers but no transaction rows.")

        return valid_records, validation_errors, total_rows

    async def import_csv_file(self, content: str, user_id: str) -> Dict[str, Any]:
        """
        Validates, inserts records for user, and executes risk analysis.
        """
        # Fetch existing user transaction IDs for deduplication
        existing_ids = set()
        skip = 0
        while True:
            existing_page = await self.db.transactions.find(
                {"user_id": user_id}
            ).skip(skip).limit(1000).to_list(1000)
            if not existing_page:
                break
            existing_ids.update(t["transaction_id"] for t in existing_page if t.get("transaction_id"))
            skip += len(existing_page)

        valid_records, validation_errors, total_rows = self.validate_and_parse_csv(content, existing_ids)

        now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
        imported_count = 0
        for record in valid_records:
            source_row = record.pop("_source_row")
            record["user_id"] = user_id
            record["created_at"] = now_str
            try:
                await self.db.transactions.insert_one(record)
                imported_count += 1
            except DuplicateKeyError:
                validation_errors.append({
                    "row": source_row,
                    "transaction_id": record["transaction_id"],
                    "reason": f"Duplicate transaction_id '{record['transaction_id']}' already exists in ledger.",
                    "field": "transaction_id",
                })

        # Run automated risk engine analysis
        analysis_res = await self.risk_engine.analyze_user_transactions(user_id)

        # Count skipped duplicates
        skipped_dup = sum(1 for e in validation_errors if "Duplicate" in e["reason"])

        return {
            "total_processed": total_rows,
            "imported_count": imported_count,
            "skipped_duplicates": skipped_dup,
            "invalid_count": len(validation_errors) - skipped_dup,
            "errors": validation_errors,
            "analyzed_alerts_count": analysis_res.get("new_alerts", 0),
        }

    async def load_demo_transactions(self, user_id: str) -> Dict[str, Any]:
        """
        Loads the official attached synthetic demonstration CSV into user's account.
        """
        sample_path = settings.SAMPLE_DATA_DIR / "sample_transactions.csv"
        if not sample_path.exists():
            # Fallback path if in backend/sample_data
            sample_path = Path(__file__).resolve().parent.parent.parent / "sample_data" / "sample_transactions.csv"

        if not sample_path.exists():
            raise HTTPException(status_code=404, detail="Sample dataset file not found on server.")

        with open(sample_path, "r", encoding="utf-8") as f:
            content = f.read()

        return await self.import_csv_file(content, user_id)
