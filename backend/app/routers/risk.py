from typing import Literal, Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from app.database import get_database
from app.schemas.schemas import (
    RiskAlertResponse,
    RiskAlertUpdate,
    RiskRuleResponse,
    RiskRuleUpdate,
)
from app.services.auth_service import get_current_user, get_current_admin, get_current_analyst
from app.services.risk_engine import RiskRuleEngine
from app.serialization import serialize_database_value
from app.services.audit_service import record_audit_event

router = APIRouter(prefix="/risk", tags=["Risk Monitoring"])

@router.post("/analyze")
async def analyze_risk(current_user: dict = Depends(get_current_analyst)):
    db = get_database()
    engine = RiskRuleEngine(db)
    user_id = str(current_user["_id"])
    result = await engine.analyze_user_transactions(user_id)
    await record_audit_event(
        user_id,
        "risk.analysis.completed",
        "risk_analysis",
        changes={"total_analyzed": result["total_analyzed"], "new_alerts": result["new_alerts"]},
    )
    return result

@router.get("/alerts")
async def list_alerts(
    status: Optional[str] = None,
    risk_category: Optional[str] = None,
    search: Optional[str] = None,
    sort_by: Literal["risk_score", "created_at"] = "risk_score",
    limit: int = Query(50, ge=1, le=200),
    skip: int = Query(0, ge=0),
    current_user: dict = Depends(get_current_user),
):
    db = get_database()
    user_id = str(current_user["_id"])

    query = {"user_id": user_id}

    if status and status.lower() != "all":
        query["status"] = status

    if risk_category and risk_category.lower() != "all":
        query["risk_category"] = risk_category

    if search:
        search_rgx = {"$regex": search, "$options": "i"}
        query["$or"] = [
            {"transaction_id": search_rgx},
            {"account_id": search_rgx},
            {"explanation": search_rgx},
        ]

    cursor = db.risk_alerts.find(query).sort(sort_by, -1).skip(skip).limit(limit)
    items = await cursor.to_list(limit)
    total = await db.risk_alerts.count_documents(query)

    missing_currency_ids = [
        item.get("transaction_id")
        for item in items
        if not item.get("currency") and item.get("transaction_id")
    ]
    currency_by_transaction = {}
    if missing_currency_ids:
        transaction_cursor = db.transactions.find({
            "user_id": user_id,
            "transaction_id": {"$in": missing_currency_ids},
        })
        related_transactions = await transaction_cursor.to_list(len(missing_currency_ids))
        currency_by_transaction = {
            transaction["transaction_id"]: transaction.get("currency") or "INR"
            for transaction in related_transactions
        }
    for item in items:
        item["currency"] = (
            item.get("currency")
            or currency_by_transaction.get(item.get("transaction_id"))
            or "INR"
        )

    return {"alerts": serialize_database_value(items), "total": total}

@router.get("/alerts/{alert_id}", response_model=RiskAlertResponse)
async def get_alert(
    alert_id: str,
    current_user: dict = Depends(get_current_user),
):
    db = get_database()
    user_id = str(current_user["_id"])

    alert = await db.risk_alerts.find_one({
        "user_id": user_id,
        "$or": [{"alert_id": alert_id}, {"_id": alert_id}],
    })
    if not alert:
        raise HTTPException(status_code=404, detail="Risk alert not found.")

    alert["id"] = str(alert.get("_id", alert.get("alert_id")))

    # Attach transaction details if available
    txn = await db.transactions.find_one({"user_id": user_id, "transaction_id": alert.get("transaction_id")})
    if txn:
        txn["id"] = str(txn.get("_id", txn.get("transaction_id")))
        alert["transaction_details"] = txn
    alert["currency"] = alert.get("currency") or (txn.get("currency") if txn else None) or "INR"

    return RiskAlertResponse(**alert)

@router.patch("/alerts/{alert_id}", response_model=RiskAlertResponse)
async def update_alert_status(
    alert_id: str,
    data: RiskAlertUpdate,
    current_user: dict = Depends(get_current_analyst),
):
    valid_statuses = ("Pending Review", "Under Investigation", "Resolved", "Dismissed")
    if data.status not in valid_statuses:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid status '{data.status}'. Must be one of: {', '.join(valid_statuses)}",
        )

    db = get_database()
    user_id = str(current_user["_id"])

    alert = await db.risk_alerts.find_one({
        "user_id": user_id,
        "$or": [{"alert_id": alert_id}, {"_id": alert_id}],
    })
    if not alert:
        raise HTTPException(status_code=404, detail="Risk alert not found.")

    previous_status = alert.get("status")
    await db.risk_alerts.update_one(
        {"_id": alert["_id"]},
        {"$set": {"status": data.status}}
    )
    await record_audit_event(
        user_id,
        "risk.alert_status.updated",
        "risk_alert",
        alert.get("alert_id", alert_id),
        changes={"from": previous_status, "to": data.status},
    )
    alert["status"] = data.status
    alert["id"] = str(alert.get("_id", alert.get("alert_id")))
    transaction = await db.transactions.find_one({
        "user_id": user_id,
        "transaction_id": alert.get("transaction_id"),
    })
    alert["currency"] = alert.get("currency") or (transaction.get("currency") if transaction else None) or "INR"
    return RiskAlertResponse(**alert)

@router.get("/rules")
async def list_rules(current_user: dict = Depends(get_current_user)):
    db = get_database()
    cursor = db.risk_rules.find()
    rules = await cursor.to_list(100)
    for r in rules:
        r["id"] = str(r.get("_id", r.get("rule_id")))
        r.pop("_id", None)
    return serialize_database_value(rules)

@router.put("/rules/{rule_id}", response_model=RiskRuleResponse)
async def update_rule(
    rule_id: str,
    rule_data: RiskRuleUpdate,
    current_admin: dict = Depends(get_current_admin),
):
    db = get_database()
    rule = await db.risk_rules.find_one({"rule_id": rule_id})
    if not rule:
        raise HTTPException(status_code=404, detail=f"Rule '{rule_id}' not found.")

    update_fields = {}
    if rule_data.name is not None:
        update_fields["name"] = rule_data.name
    if rule_data.description is not None:
        update_fields["description"] = rule_data.description
    if rule_data.weight is not None:
        update_fields["weight"] = max(1, min(100, rule_data.weight))
    if rule_data.is_enabled is not None:
        update_fields["is_enabled"] = rule_data.is_enabled
    if rule_data.parameters is not None:
        current_params = rule.get("parameters", {})
        current_params.update(rule_data.parameters)
        update_fields["parameters"] = current_params

    if update_fields:
        await db.risk_rules.update_one({"rule_id": rule_id}, {"$set": update_fields})
        await record_audit_event(
            str(current_admin["_id"]),
            "risk.rule.updated",
            "risk_rule",
            rule_id,
            changes={"updated_fields": sorted(update_fields)},
        )
        rule.update(update_fields)

    rule["id"] = str(rule.get("_id", rule.get("rule_id")))
    return RiskRuleResponse(**rule)
