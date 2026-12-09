import uuid
from datetime import datetime, timezone, timedelta
from collections import Counter, defaultdict
from typing import Optional, Literal, List

from fastapi import APIRouter, Depends, HTTPException, Query

from app.database import get_database
from app.schemas.schemas import InvestigationCreate, InvestigationUpdate, InvestigationResponse
from app.services.auth_service import get_current_user, get_current_analyst
from app.serialization import serialize_database_value
from app.services.audit_service import record_audit_event
from app.services.risk_engine import RiskRuleEngine

router = APIRouter(prefix="/investigations", tags=["Investigations"])
STATUSES = {"Open", "Under Review", "Pending Review", "Under Investigation", "Resolved", "Closed", "Dismissed"}


def _parse_date(value):
    if isinstance(value, datetime):
        return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d"):
        try:
            return datetime.strptime(str(value), fmt).replace(tzinfo=timezone.utc)
        except (TypeError, ValueError):
            pass
    return None


async def _account_analysis(db, user_id: str, account_id: str):
    transactions = await db.transactions.find({"user_id": user_id, "account_id": account_id}).sort("transaction_date", 1).to_list(10000)
    if not transactions:
        raise HTTPException(status_code=404, detail="No transactions were found for this account in your records.")
    engine = RiskRuleEngine(db)
    rules = await engine.get_active_rules()
    evaluated = []
    for txn in transactions:
        result = await engine.evaluate_transaction(txn, user_id, rules)
        item = serialize_database_value(txn)
        item["risk_score"] = result["risk_score"]
        item["risk_category"] = result["risk_category"]
        item["risk_explanation"] = result["explanation"]
        item["risk_triggered_rules"] = result["triggered_rules"]
        evaluated.append(item)

    alerts = await db.risk_alerts.find({"user_id": user_id, "account_id": account_id}).sort("created_at", -1).to_list(10000)
    rules_by_id = {rule.get("rule_id"): rule for rule in rules}
    totals = defaultdict(float)
    amount_groups = defaultdict(list)
    parsed_dates = []
    for txn in evaluated:
        currency = str(txn.get("currency") or "INR").upper()
        amount = float(txn.get("amount") or 0)
        totals[currency] += amount
        amount_groups[(currency, amount)].append(txn)
        parsed_dates.append((txn, _parse_date(txn.get("transaction_date"))))
    repeated = []
    for (currency, amount), group in amount_groups.items():
        if len(group) > 1:
            repeated.append({"currency": currency, "amount": amount, "count": len(group), "transaction_ids": [txn.get("transaction_id") for txn in group]})
    rapid_rule = rules_by_id.get("RULE-RAPID-SUCCESSION", {})
    rapid_window = int((rapid_rule.get("parameters") or {}).get("rapid_window_minutes", 15))
    rapid_threshold = int((rapid_rule.get("parameters") or {}).get("rapid_count_threshold", 3))
    sorted_dates = sorted((date for _, date in parsed_dates if date), key=lambda value: value)
    max_rapid = 0
    right = 0
    for left, start in enumerate(sorted_dates):
        while right < len(sorted_dates) and sorted_dates[right] <= start + timedelta(minutes=rapid_window):
            right += 1
        max_rapid = max(max_rapid, right - left)
    frequency = [f"Observed {max_rapid} transactions in a {rapid_window}-minute window; configured rule threshold is {rapid_threshold}." ] if max_rapid >= rapid_threshold else [f"Peak observed frequency was {max_rapid} transactions per {rapid_window}-minute window; configured threshold is {rapid_threshold}."]
    daily_rule = rules_by_id.get("RULE-FREQUENT-TRANSFERS", {})
    daily_threshold = int((daily_rule.get("parameters") or {}).get("daily_velocity_threshold", 4))
    by_day = Counter(date.strftime("%Y-%m-%d") for date in sorted_dates)
    max_daily = max(by_day.values(), default=0)
    frequency.append(f"Highest observed daily count was {max_daily}; configured elevated-velocity threshold is more than {daily_threshold}.")

    timing_rule = rules_by_id.get("RULE-UNUSUAL-TIMING", {})
    timing_params = timing_rule.get("parameters") or {}
    timing_start = int(timing_params.get("timing_start_hour", 23))
    timing_end = int(timing_params.get("timing_end_hour", 5))
    unusual_dates = [date for date in sorted_dates if date.hour >= timing_start or date.hour < timing_end]
    timing = [f"{len(unusual_dates)} of {len(sorted_dates)} dated transactions occurred during the configured unusual-time window ({timing_start}:00–{timing_end}:00)."] if sorted_dates else ["Transaction timestamps are insufficient to assess timing patterns."]

    high_amount_rule = rules_by_id.get("RULE-HIGH-AMOUNT", {})
    high_params = high_amount_rule.get("parameters") or {}
    thresholds = high_params.get("thresholds_by_currency") or {"INR": high_params.get("high_amount_threshold", 50000)}
    high_value = []
    for txn in evaluated:
        currency = str(txn.get("currency") or "INR").upper()
        threshold = thresholds.get(currency) if isinstance(thresholds, dict) else None
        if threshold is not None and float(txn.get("amount") or 0) >= float(threshold):
            high_value.append(txn.get("transaction_id"))
    if high_value:
        repeated.append({"pattern": "configured_high_value_threshold", "transaction_count": len(high_value), "transaction_ids": high_value})

    valid_dates = [date for date in sorted_dates if date]
    history_available = bool(valid_dates and valid_dates[-1] - valid_dates[0] >= timedelta(days=30))
    if history_available:
        newest = valid_dates[-1]
        recent_start = newest - timedelta(days=30)
        previous_start = newest - timedelta(days=60)
        recent_count = sum(recent_start < date <= newest for date in valid_dates)
        previous_count = sum(previous_start < date <= recent_start for date in valid_dates)
        frequency.append(f"Recent 30-day activity: {recent_count}; preceding 30-day activity: {previous_count}.")

    categories = Counter(txn.get("risk_category", "Low") for txn in evaluated)
    score_max = max((int(txn.get("risk_score") or 0) for txn in evaluated), default=0)
    summary = (f"{len(evaluated)} account transactions were assessed against {len(rules)} enabled deterministic rules. "
               f"{categories.get('High', 0)} high, {categories.get('Medium', 0)} medium, and {categories.get('Low', 0)} low transaction assessments. "
               f"No account-level fraud conclusion is made by this analysis.")
    return {
        "account_id": account_id, "transactions": evaluated, "alerts": serialize_database_value(alerts),
        "related_transaction_ids": [txn.get("transaction_id") for txn in evaluated],
        "related_alert_ids": [alert.get("alert_id") for alert in alerts],
        "account_risk_summary": summary, "relevant_transaction_count": len(evaluated),
        "combined_transaction_value": next(iter(totals.values())) if len(totals) == 1 else None,
        "combined_value_by_currency": dict(totals),
        "average_transaction_amount": (next(iter(totals.values())) / len(evaluated)) if len(totals) == 1 else None,
        "repeated_transaction_patterns": repeated, "frequency_observations": frequency,
        "timing_observations": timing, "historical_comparison_available": history_available,
        "risk_score": score_max,
        "risk_category": "High" if categories.get("High") else "Medium" if categories.get("Medium") else "Low",
    }


async def _load_case(db, user_id: str, investigation_id: str):
    inv = await db.investigations.find_one({"user_id": user_id, "$or": [
        {"investigation_id": investigation_id}, {"_id": investigation_id}
    ]})
    if not inv:
        raise HTTPException(status_code=404, detail="Investigation case not found.")
    if inv.get("investigation_type", "Transaction") == "Account":
        txn_ids = inv.get("transaction_ids") or []
        alert_ids = inv.get("alert_ids") or []
        related_txns = await db.transactions.find({"user_id": user_id, "account_id": inv.get("account_id"), "transaction_id": {"$in": txn_ids}}).sort("transaction_date", -1).to_list(1000) if txn_ids else []
        related_alerts = await db.risk_alerts.find({"user_id": user_id, "account_id": inv.get("account_id"), "alert_id": {"$in": alert_ids}}).sort("created_at", -1).to_list(1000) if alert_ids else []
        for item in related_txns:
            item["id"] = str(item.get("_id", item.get("transaction_id")))
        for item in related_alerts:
            item["id"] = str(item.get("_id", item.get("alert_id")))
        inv["related_transactions"] = related_txns
        inv["related_alerts"] = related_alerts
    txn = await db.transactions.find_one({"user_id": user_id, "transaction_id": inv.get("transaction_id")}) if inv.get("transaction_id") else None
    if txn:
        txn["id"] = str(txn.get("_id", txn.get("transaction_id")))
        inv["transaction"] = txn
    alert_id = inv.get("alert_id")
    alert = await db.risk_alerts.find_one({"user_id": user_id, "alert_id": alert_id}) if alert_id else None
    if alert:
        alert["id"] = str(alert.get("_id", alert.get("alert_id")))
        inv["alert"] = alert
    inv["id"] = str(inv.get("_id", inv.get("investigation_id")))
    return InvestigationResponse(**serialize_database_value(inv))


@router.post("/", response_model=InvestigationResponse)
async def create_investigation(data: InvestigationCreate, current_user: dict = Depends(get_current_analyst)):
    db = get_database()
    user_id = str(current_user["_id"])
    alert = None
    transaction = None
    account_data = None
    transaction_ids: List[str] = []
    alert_ids: List[str] = []
    score = None
    category = None
    if data.investigation_type == "Account":
        account_data = await _account_analysis(db, user_id, data.account_id)
        account_transactions = {txn.get("transaction_id"): txn for txn in account_data["transactions"]}
        transaction_ids = list(dict.fromkeys(data.transaction_ids or list(account_transactions)))
        if not transaction_ids or any(txn_id not in account_transactions for txn_id in transaction_ids):
            raise HTTPException(status_code=400, detail="Select one or more transactions belonging to this account.")
        account_alerts = {item.get("alert_id"): item for item in account_data["alerts"]}
        auto_alert_ids = [alert_id for alert_id, item in account_alerts.items() if item.get("transaction_id") in transaction_ids]
        alert_ids = list(dict.fromkeys(data.alert_ids or auto_alert_ids))
        if any(alert_id not in account_alerts or account_alerts[alert_id].get("transaction_id") not in transaction_ids for alert_id in alert_ids):
            raise HTTPException(status_code=400, detail="Every selected alert must belong to this user, account, and selected transactions.")
        cases = await db.investigations.find({"user_id": user_id, "account_id": data.account_id, "investigation_type": "Account"}).to_list(1000)
        active = next((case for case in cases if case.get("status", "Open") not in {"Resolved", "Closed", "Dismissed"}), None)
        if active:
            raise HTTPException(status_code=409, detail=f"An active account investigation already exists: {active.get('investigation_id')}.")
        selected = [account_transactions[txn_id] for txn_id in transaction_ids]
        score = max((int(txn.get("risk_score") or 0) for txn in selected), default=0)
        category = "High" if any(txn.get("risk_category") == "High" for txn in selected) else "Medium" if any(txn.get("risk_category") == "Medium" for txn in selected) else "Low"
    else:
        if not data.transaction_id:
            raise HTTPException(status_code=422, detail="Transaction ID is required for transaction-level investigations.")
        transaction = await db.transactions.find_one({"user_id": user_id, "transaction_id": data.transaction_id})
        if not transaction:
            raise HTTPException(status_code=404, detail=f"Transaction '{data.transaction_id}' not found.")
        if data.account_id != transaction.get("account_id"):
            raise HTTPException(status_code=400, detail="The account ID does not match the selected transaction.")
        if data.alert_id:
            alert = await db.risk_alerts.find_one({"user_id": user_id, "alert_id": data.alert_id, "transaction_id": data.transaction_id})
            if not alert:
                raise HTTPException(status_code=404, detail="The selected risk alert was not found for this transaction.")
            existing = await db.investigations.find_one({"user_id": user_id, "alert_id": data.alert_id})
            if existing:
                raise HTTPException(status_code=409, detail=f"Alert already has investigation {existing.get('investigation_id')}.")
        else:
            candidate_alert = await db.risk_alerts.find_one({"user_id": user_id, "transaction_id": data.transaction_id})
            if candidate_alert:
                existing = await db.investigations.find_one({"user_id": user_id, "alert_id": candidate_alert.get("alert_id")})
                if not existing:
                    alert = candidate_alert
        if transaction.get("risk_score") is None or transaction.get("risk_category") not in ("Low", "Medium", "High"):
            raise HTTPException(status_code=409, detail="This transaction has not been analyzed. Run the risk engine before opening an investigation.")
        resolved_alert_id = alert.get("alert_id") if alert else None
        transaction_ids = [data.transaction_id]
        alert_ids = [resolved_alert_id] if resolved_alert_id else []
        score = alert.get("risk_score", transaction["risk_score"]) if alert else transaction["risk_score"]
        category = alert.get("risk_category", transaction["risk_category"]) if alert else transaction["risk_category"]
    now = datetime.now(timezone.utc).isoformat()
    inv_id = f"INV-{uuid.uuid4().hex[:10].upper()}"
    doc = {
        "investigation_id": inv_id, "investigation_type": data.investigation_type,
        "transaction_id": data.transaction_id if data.investigation_type == "Transaction" else None,
        "transaction_ids": transaction_ids, "alert_ids": alert_ids, "account_id": data.account_id,
        "alert_id": (alert.get("alert_id") if alert else None) if data.investigation_type == "Transaction" else None,
        "risk_score": score, "risk_category": category,
        "status": data.status or "Open", "notes": data.notes or "", "findings": "", "recommendations": "",
        "title": data.title or (f"Account review: {data.account_id}" if data.investigation_type == "Account" else f"Transaction review: {data.transaction_id}"),
        "description": data.description or "", "priority": data.priority or "Medium",
        "assigned_analyst": data.assigned_analyst or user_id,
        "user_id": user_id, "created_by": user_id, "created_at": now, "updated_at": now,
        "timeline": [{"event": "case.created", "user_id": user_id, "timestamp": now}],
    }
    if account_data:
        for key in ("account_risk_summary", "relevant_transaction_count", "combined_transaction_value", "combined_value_by_currency", "average_transaction_amount", "repeated_transaction_patterns", "frequency_observations", "timing_observations", "historical_comparison_available"):
            doc[key] = account_data[key]
    result = await db.investigations.insert_one(doc)
    doc["_id"] = result.inserted_id
    await record_audit_event(user_id, "investigation.created", "investigation", inv_id, {
        "investigation_type": data.investigation_type, "transaction_id": data.transaction_id,
        "transaction_ids": transaction_ids, "alert_id": data.alert_id, "risk_score": doc["risk_score"],
        "risk_category": doc["risk_category"], "status": doc["status"],
    })
    if alert and alert.get("status") not in {"Resolved", "Dismissed"}:
        await db.risk_alerts.update_one({"_id": alert["_id"]}, {"$set": {"status": "Under Investigation"}})
    return await _load_case(db, user_id, inv_id)


@router.get("/stats")
async def investigation_stats(current_user: dict = Depends(get_current_user)):
    db = get_database()
    uid = str(current_user["_id"])
    cases = await db.investigations.find({"user_id": uid}).to_list(100000)
    transactions = await db.transactions.find({"user_id": uid}).to_list(100000)
    alerts = await db.risk_alerts.count_documents({"user_id": uid})
    return {
        "total": len(cases),
        "transaction_investigations": sum(c.get("investigation_type", "Transaction") == "Transaction" for c in cases),
        "account_investigations": sum(c.get("investigation_type") == "Account" for c in cases),
        "total_transactions_analyzed": sum(c.get("risk_score") is not None for c in transactions),
        "total_risk_alerts": alerts,
        "open": sum(c.get("status", "Open") in {"Open", "Pending Review", "Under Investigation", "Under Review"} for c in cases),
        "under_investigation": sum(c.get("status") in {"Under Review", "Under Investigation", "Pending Review"} for c in cases),
        "under_review": sum(c.get("status") in {"Under Review", "Under Investigation", "Pending Review"} for c in cases),
        "high_risk": sum(c.get("risk_category") == "High" for c in cases),
        "resolved": sum(c.get("status") == "Resolved" for c in cases),
    }


@router.get("/account-analysis/{account_id}")
async def get_account_analysis(account_id: str, current_user: dict = Depends(get_current_user)):
    return await _account_analysis(get_database(), str(current_user["_id"]), account_id)


@router.get("/")
async def list_investigations(
    status: Optional[str] = None, risk_category: Optional[str] = None, priority: Optional[str] = None,
    investigation_type: Optional[Literal["Transaction", "Account"]] = None,
    search: Optional[str] = None, sort_by: Literal["created_at", "priority"] = "created_at",
    order: Literal["asc", "desc"] = "desc", limit: int = Query(50, ge=1, le=200),
    skip: int = Query(0, ge=0), current_user: dict = Depends(get_current_user),
):
    db = get_database()
    uid = str(current_user["_id"])
    query = {"user_id": uid}
    if status and status.lower() != "all": query["status"] = status
    if risk_category and risk_category.lower() != "all": query["risk_category"] = risk_category
    if priority and priority.lower() != "all": query["priority"] = priority
    if investigation_type and investigation_type.lower() != "all": query["investigation_type"] = investigation_type
    if search:
        query["$or"] = [{key: {"$regex": search, "$options": "i"}} for key in ("investigation_id", "transaction_id", "account_id")]
        query["$or"].append({"transaction_ids": {"$regex": search, "$options": "i"}})
    total = await db.investigations.count_documents(query)
    if sort_by == "priority":
        priority_order = {"Critical": 4, "High": 3, "Medium": 2, "Low": 1}
        items = await db.investigations.find(query).to_list(100000)
        items.sort(key=lambda item: priority_order.get(item.get("priority", "Medium"), 0), reverse=order == "desc")
        items = items[skip:skip + limit]
    else:
        direction = 1 if order == "asc" else -1
        items = await db.investigations.find(query).sort("created_at", direction).skip(skip).limit(limit).to_list(limit)
    for item in items:
        item["id"] = str(item.get("_id", item.get("investigation_id")))
    return {"investigations": serialize_database_value(items), "total": total}


@router.get("/{investigation_id}/timeline")
async def investigation_timeline(investigation_id: str, current_user: dict = Depends(get_current_user)):
    uid = str(current_user["_id"])
    await _load_case(get_database(), uid, investigation_id)
    cursor = get_database().audit_logs.find({"user_id": uid, "entity_type": "investigation", "entity_id": investigation_id}).sort("timestamp", 1)
    events = await cursor.to_list(1000)
    return {"events": serialize_database_value(events)}


@router.get("/{investigation_id}", response_model=InvestigationResponse)
async def get_investigation(investigation_id: str, current_user: dict = Depends(get_current_user)):
    return await _load_case(get_database(), str(current_user["_id"]), investigation_id)


@router.patch("/{investigation_id}", response_model=InvestigationResponse)
async def update_investigation(investigation_id: str, data: InvestigationUpdate, current_user: dict = Depends(get_current_analyst)):
    db = get_database()
    uid = str(current_user["_id"])
    inv = await db.investigations.find_one({"user_id": uid, "$or": [{"investigation_id": investigation_id}, {"_id": investigation_id}]})
    if not inv: raise HTTPException(status_code=404, detail="Investigation case not found.")
    now = datetime.now(timezone.utc).isoformat()
    updates = {"updated_at": now}
    changed = []
    if data.status is not None:
        if data.status not in STATUSES: raise HTTPException(status_code=400, detail="Invalid case status.")
        if data.status == "Resolved" and inv.get("status") != "Resolved":
            if not data.resolution_summary or not data.resolution_summary.strip():
                raise HTTPException(status_code=422, detail="A resolution summary is required to resolve a case.")
            updates.update({"resolved_by": uid, "resolved_at": now, "resolution_summary": data.resolution_summary.strip()})
        updates["status"] = data.status
        if inv.get("status") != data.status: changed.append("status")
    if data.evidence_document_ids is not None:
        unique_ids = list(dict.fromkeys(data.evidence_document_ids))
        if unique_ids:
            owned = await db.documents.find({"user_id": uid, "document_id": {"$in": unique_ids}}).to_list(len(unique_ids))
            if len(owned) != len(unique_ids):
                raise HTTPException(status_code=404, detail="One or more selected evidence documents were not found in your Document Library.")
        updates["evidence_document_ids"] = unique_ids
        changed.append("evidence_document_ids")
    if data.assigned_analyst is not None and data.assigned_analyst != inv.get("assigned_analyst"):
        assignee = await db.users.find_one({"_id": data.assigned_analyst})
        if not assignee or assignee.get("role") not in {"admin", "risk_analyst", "user"}:
            raise HTTPException(status_code=404, detail="Assigned analyst account was not found or is not eligible.")
    for field in ("notes", "findings", "recommendations", "resolution_summary", "assigned_analyst"):
        value = getattr(data, field)
        if value is not None and value != inv.get(field):
            updates[field] = value
            changed.append(field)
    await db.investigations.update_one({"_id": inv["_id"]}, {"$set": updates})
    if changed:
        action = "investigation.status_changed" if "status" in changed else "investigation.updated"
        if "assigned_analyst" in changed: action = "investigation.assigned"
        if "notes" in changed: action = "investigation.note_updated"
        await record_audit_event(uid, action, "investigation", inv.get("investigation_id", investigation_id), {
            "fields": changed, "status": {"from": inv.get("status"), "to": updates.get("status")} if "status" in changed else None,
            "assigned_analyst": updates.get("assigned_analyst"),
        })
    return await _load_case(db, uid, investigation_id)
