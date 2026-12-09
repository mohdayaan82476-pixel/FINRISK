import logging
import re
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional
import uuid

logger = logging.getLogger("finrisk.risk_engine")

class RiskRuleEngine:
    def __init__(self, db):
        self.db = db

    async def get_active_rules(self) -> List[Dict[str, Any]]:
        cursor = self.db.risk_rules.find({"is_enabled": True})
        return await cursor.to_list(100)

    async def evaluate_transaction(
        self,
        transaction: Dict[str, Any],
        user_id: str,
        rules: Optional[List[Dict[str, Any]]] = None,
    ) -> Dict[str, Any]:
        """
        Evaluates a single transaction against active deterministic monitoring rules.
        Calculates a capped risk score (0-100) and categorizes into Low, Medium, High.
        """
        if rules is None:
            rules = await self.get_active_rules()

        triggered_rules = []
        total_score = 0

        # Parse transaction date
        txn_date_str = transaction.get("transaction_date") or transaction.get("timestamp")
        txn_date = None
        for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d"):
            try:
                txn_date = datetime.strptime(str(txn_date_str), fmt)
                break
            except Exception:
                continue

        amount = float(transaction.get("amount", 0.0))
        currency = str(transaction.get("currency") or "INR").strip().upper()
        if not re.fullmatch(r"[A-Z]{3}", currency):
            currency = "UNKNOWN"
        account_id = transaction.get("account_id")
        merchant = transaction.get("merchant") or transaction.get("recipient") or ""
        beneficiary_id = str(transaction.get("beneficiary_id") or "").strip()
        desc = transaction.get("description", "")
        location = transaction.get("location", "")
        alert_cutoff = 25
        high_risk_cutoff = 60

        for rule in rules:
            rule_id = rule.get("rule_id")
            params = rule.get("parameters", {})
            weight = rule.get("weight", 15)

            # 1. High Transaction Amount Rule
            if rule_id == "RULE-HIGH-AMOUNT":
                if isinstance(params, dict):
                    if params.get("alert_score_cutoff") is not None:
                        alert_cutoff = max(1, min(100, int(params["alert_score_cutoff"])))
                    if params.get("high_risk_cutoff") is not None:
                        high_risk_cutoff = max(10, min(100, int(params["high_risk_cutoff"])))
                configured_thresholds = params.get("thresholds_by_currency", {})
                threshold = configured_thresholds.get(currency) if isinstance(configured_thresholds, dict) else None
                if threshold is None and currency == "INR":
                    threshold = params.get("high_amount_threshold", 50000.0)
                if threshold is not None and amount >= float(threshold):
                    formatted_amount = f"₹{amount:,.2f}" if currency == "INR" else f"{currency} {amount:,.2f}"
                    formatted_threshold = f"₹{float(threshold):,.2f}" if currency == "INR" else f"{currency} {float(threshold):,.2f}"
                    triggered_rules.append({
                        "rule_id": rule_id,
                        "rule_name": rule.get("name", "High Transaction Amount"),
                        "description": f"Transaction amount of {formatted_amount} exceeds threshold of {formatted_threshold}.",
                        "weight": weight,
                        "details": f"High monetary exposure observed (Threshold: {formatted_threshold}). Requires review.",
                    })
                    total_score += weight

            # 2. Rapid Multi-Transaction Frequency Rule (e.g. >= 3 txns in 15 mins for same account)
            elif rule_id == "RULE-RAPID-SUCCESSION" and txn_date and account_id:
                window_mins = int(params.get("rapid_window_minutes", 15))
                count_thresh = int(params.get("rapid_count_threshold", 3))

                start_window = (txn_date - timedelta(minutes=window_mins)).strftime("%Y-%m-%d %H:%M:%S")
                end_window = (txn_date + timedelta(minutes=window_mins)).strftime("%Y-%m-%d %H:%M:%S")

                nearby_cursor = self.db.transactions.find({
                    "user_id": user_id,
                    "account_id": account_id,
                    "transaction_date": {"$gte": start_window, "$lte": end_window},
                })
                nearby_txns = await nearby_cursor.to_list(100)
                if len(nearby_txns) >= count_thresh:
                    triggered_rules.append({
                        "rule_id": rule_id,
                        "rule_name": rule.get("name", "Rapid Multi-Transaction Frequency"),
                        "description": f"Observed {len(nearby_txns)} transactions within a {window_mins}-minute temporal window for account {account_id}.",
                        "weight": weight,
                        "details": f"Rapid velocity indicator triggered: {len(nearby_txns)} transactions in rapid succession.",
                    })
                    total_score += weight

            # 3. Repeated Identical Transactions (Same amount and merchant within 24h)
            elif rule_id == "RULE-REPEATED-TXN" and txn_date and account_id and merchant:
                window_hours = int(params.get("repeated_window_hours", 24))
                start_window = (txn_date - timedelta(hours=window_hours)).strftime("%Y-%m-%d %H:%M:%S")

                repeated_query = {
                    "user_id": user_id,
                    "account_id": account_id,
                    "amount": amount,
                    "merchant": merchant,
                    "transaction_date": {"$gte": start_window, "$lte": txn_date_str},
                    "transaction_id": {"$ne": transaction.get("transaction_id")},
                }
                if currency == "UNKNOWN":
                    repeated_query["currency"] = transaction.get("currency")
                elif transaction.get("currency"):
                    repeated_query["currency"] = currency
                else:
                    repeated_query["$or"] = [{"currency": None}, {"currency": "INR"}]
                repeated_cursor = self.db.transactions.find(repeated_query)
                repeated_txns = await repeated_cursor.to_list(10)
                if len(repeated_txns) > 0:
                    formatted_amount = f"₹{amount:,.2f}" if currency == "INR" else f"{currency} {amount:,.2f}"
                    triggered_rules.append({
                        "rule_id": rule_id,
                        "rule_name": rule.get("name", "Repeated Identical Transactions"),
                        "description": f"Identical amount ({formatted_amount}) to merchant '{merchant}' repeated {len(repeated_txns) + 1} times within {window_hours} hours.",
                        "weight": weight,
                        "details": f"Recurring transaction pattern identified with matching amounts and counterparties.",
                    })
                    total_score += weight

            # 4. Unusual Transaction Timing (Late night: 23:00 to 05:00)
            elif rule_id == "RULE-UNUSUAL-TIMING" and txn_date:
                start_hr = int(params.get("timing_start_hour", 23))
                end_hr = int(params.get("timing_end_hour", 5))
                hour = txn_date.hour

                is_unusual = (hour >= start_hr) or (hour < end_hr)
                if is_unusual:
                    triggered_rules.append({
                        "rule_id": rule_id,
                        "rule_name": rule.get("name", "Unusual Transaction Timing"),
                        "description": f"Transaction executed at {txn_date.strftime('%H:%M:%S')} during non-standard nocturnal hours ({start_hr}:00 - 0{end_hr}:00).",
                        "weight": weight,
                        "details": "Timing deviation detected outside standard business and consumer banking windows.",
                    })
                    total_score += weight

            # 5. Frequent Daily Transfers / High Velocity (> 4 operations on same calendar day)
            elif rule_id == "RULE-FREQUENT-TRANSFERS" and txn_date and account_id:
                velocity_thresh = int(params.get("daily_velocity_threshold", 4))
                day_start = txn_date.strftime("%Y-%m-%d 00:00:00")
                day_end = txn_date.strftime("%Y-%m-%d 23:59:59")

                daily_cursor = self.db.transactions.find({
                    "user_id": user_id,
                    "account_id": account_id,
                    "transaction_date": {"$gte": day_start, "$lte": day_end},
                })
                daily_txns = await daily_cursor.to_list(100)
                if len(daily_txns) > velocity_thresh:
                    triggered_rules.append({
                        "rule_id": rule_id,
                        "rule_name": rule.get("name", "High Daily Transaction Velocity"),
                        "description": f"Account {account_id} executed {len(daily_txns)} transactions on {txn_date.strftime('%Y-%m-%d')} (Threshold: {velocity_thresh}).",
                        "weight": weight,
                        "details": "Elevated single-day operational frequency indicates burst velocity.",
                    })
                    total_score += weight

            # 6. Data Inconsistency & Incomplete Fields
            elif rule_id == "RULE-DATA-INCONSISTENCY":
                inconsistencies = []
                if not merchant or merchant.strip().lower() in ("unknown", "n/a", "none", ""):
                    inconsistencies.append("missing counterparty/merchant")
                if not desc or len(desc.strip()) < 3:
                    inconsistencies.append("uninformative description")
                if not location or location.strip().lower() in ("unknown", ""):
                    inconsistencies.append("unspecified geographic origin")

                if inconsistencies:
                    triggered_rules.append({
                        "rule_id": rule_id,
                        "rule_name": rule.get("name", "Data Inconsistency & Incomplete Fields"),
                        "description": f"Transaction record contains data quality defects: {', '.join(inconsistencies)}.",
                        "weight": weight,
                        "details": "Incomplete transaction metadata requires compliance clarification.",
                    })
                    total_score += weight

            # 7. High-Risk Vendor / Beneficiary Watchlist
            elif rule_id == "RULE-HIGH-RISK-VENDOR":
                vendors = [
                    str(v).strip().lower()
                    for v in (params.get("watchlist_vendors") or [])
                    if str(v).strip()
                ]
                beneficiaries = [
                    str(b).strip().lower()
                    for b in (params.get("watchlist_beneficiaries") or [])
                    if str(b).strip()
                ]
                merchant_norm = merchant.strip().lower()
                beneficiary_norm = beneficiary_id.lower()

                matched_vendor = next(
                    (v for v in vendors if merchant_norm and (merchant_norm == v or v in merchant_norm)),
                    None,
                )
                matched_beneficiary = next(
                    (b for b in beneficiaries if beneficiary_norm and beneficiary_norm == b),
                    None,
                )

                if matched_vendor or matched_beneficiary:
                    match_parts = []
                    if matched_vendor:
                        match_parts.append(f"merchant '{merchant}' matched watchlist entry '{matched_vendor}'")
                    if matched_beneficiary:
                        match_parts.append(f"beneficiary '{beneficiary_id}' matched watchlist ID")
                    triggered_rules.append({
                        "rule_id": rule_id,
                        "rule_name": rule.get("name", "High-Risk Vendor / Beneficiary Watchlist"),
                        "description": f"Counterparty watchlist match: {'; '.join(match_parts)}.",
                        "weight": weight,
                        "details": "Watchlisted vendor or beneficiary requires Enhanced Due Diligence (EDD) review.",
                    })
                    total_score += weight

        # Cap risk score at 100
        final_score = min(total_score, 100)

        # Categorize
        medium_cutoff = max(10, min(30, high_risk_cutoff - 5))
        if final_score >= high_risk_cutoff:
            category = "High"
        elif final_score >= medium_cutoff:
            category = "Medium"
        else:
            category = "Low"

        # Generate objective explanation
        if triggered_rules:
            reasons = [r["rule_name"] for r in triggered_rules]
            explanation = f"Potential Risk Indicator: Triggered {len(triggered_rules)} rule(s) ({', '.join(reasons)}). Requires review."
        else:
            explanation = "Transaction conforms to standard deterministic risk profile boundaries."

        return {
            "risk_score": final_score,
            "risk_category": category,
            "triggered_rules": triggered_rules,
            "explanation": explanation,
            "has_alert": final_score >= alert_cutoff,
        }

    async def analyze_user_transactions(self, user_id: str) -> Dict[str, Any]:
        """
        Runs batch risk analysis over all transactions for the user.
        Generates or updates risk_alerts collection.
        """
        rules = await self.get_active_rules()
        cursor = self.db.transactions.find({"user_id": user_id})
        transactions = await cursor.to_list(None)

        new_alerts = 0
        now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")

        for txn in transactions:
            eval_result = await self.evaluate_transaction(txn, user_id, rules)
            assessment_fields = {
                "risk_score": eval_result["risk_score"],
                "risk_category": eval_result["risk_category"],
                "risk_explanation": eval_result["explanation"],
                "risk_triggered_rules": eval_result["triggered_rules"],
                "risk_analyzed_at": now_str,
            }
            await self.db.transactions.update_one(
                {"user_id": user_id, "transaction_id": txn.get("transaction_id")},
                {"$set": assessment_fields},
            )

            existing_alert = await self.db.risk_alerts.find_one({
                "user_id": user_id,
                "transaction_id": txn.get("transaction_id"),
            })

            if eval_result["has_alert"]:
                alert_data = {
                    "alert_id": existing_alert.get("alert_id") if existing_alert else f"ALT-{uuid.uuid4().hex[:8].upper()}",
                    "transaction_id": txn.get("transaction_id"),
                    "account_id": txn.get("account_id"),
                    "amount": float(txn.get("amount", 0.0)),
                    "currency": str(txn.get("currency") or "INR").upper(),
                    "transaction_date": txn.get("transaction_date", now_str),
                    "risk_score": eval_result["risk_score"],
                    "risk_category": eval_result["risk_category"],
                    "triggered_rules": eval_result["triggered_rules"],
                    "explanation": eval_result["explanation"],
                    "status": existing_alert.get("status", "Pending Review") if existing_alert else "Pending Review",
                    "user_id": user_id,
                    "updated_at": now_str,
                }
                if existing_alert:
                    await self.db.risk_alerts.update_one(
                        {"_id": existing_alert["_id"]},
                        {"$set": alert_data}
                    )
                else:
                    alert_data["created_at"] = now_str
                    await self.db.risk_alerts.insert_one(alert_data)
                    new_alerts += 1
            else:
                if existing_alert and existing_alert.get("status") == "Pending Review":
                    investigation = await self.db.investigations.find_one({
                        "user_id": user_id,
                        "transaction_id": txn.get("transaction_id"),
                    })
                    if investigation is None:
                        await self.db.risk_alerts.delete_one({"_id": existing_alert["_id"]})
                    else:
                        await self.db.risk_alerts.update_one(
                            {"_id": existing_alert["_id"]},
                            {"$set": {**assessment_fields, "updated_at": now_str}},
                        )
                elif existing_alert:
                    await self.db.risk_alerts.update_one(
                        {"_id": existing_alert["_id"]},
                        {"$set": {**assessment_fields, "updated_at": now_str}},
                    )

        return {
            "total_analyzed": len(transactions),
            "new_alerts": new_alerts,
            "message": f"Successfully analyzed {len(transactions)} transactions.",
        }
