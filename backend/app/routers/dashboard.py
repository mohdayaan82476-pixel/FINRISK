from collections import defaultdict
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException, Query
from app.database import get_database
from app.schemas.schemas import DashboardSummaryResponse, DashboardChartsResponse, DemoLoadResponse
from app.services.audit_service import record_audit_event
from app.services.auth_service import get_current_analyst, get_current_user
from app.services.document_service import DocumentService
from app.services.transaction_service import TransactionService

router = APIRouter(prefix="/dashboard", tags=["Dashboard Analytics"])


@router.post("/load-demo", response_model=DemoLoadResponse)
async def load_full_demo_data(current_user: dict = Depends(get_current_analyst)):
    """Loads and analyzes sample transactions and indexes sample compliance documents from sample_data/."""
    user_id = str(current_user["_id"])
    tx_result = await TransactionService().load_demo_transactions(user_id)
    doc_result = await DocumentService().load_demo_documents(user_id)

    await record_audit_event(
        user_id,
        "dashboard.demo_loaded",
        "demo_import",
        changes={
            "imported_count": tx_result["imported_count"],
            "skipped_duplicates": tx_result["skipped_duplicates"],
            "analyzed_alerts_count": tx_result["analyzed_alerts_count"],
            "documents_indexed": doc_result["indexed_count"],
            "documents_skipped": doc_result["skipped_duplicates"],
        },
    )

    return DemoLoadResponse(
        **tx_result,
        documents_total=doc_result["total_files"],
        documents_indexed=doc_result["indexed_count"],
        documents_skipped=doc_result["skipped_duplicates"],
        documents_failed=doc_result["failed_count"],
    )

@router.get("/summary", response_model=DashboardSummaryResponse)
async def get_dashboard_summary(current_user: dict = Depends(get_current_user)):
    db = get_database()
    user_id = str(current_user["_id"])

    # 1. Total transactions and total monetary volume
    tx_cursor = db.transactions.find({"user_id": user_id})
    txns = await tx_cursor.to_list(10000)
    total_tx = len(txns)
    total_volume_by_currency = defaultdict(float)
    successful_statuses = {"success", "successful", "completed", "settled", "processed"}
    failed_statuses = {"failed", "declined", "rejected", "error"}
    successful_transactions = 0
    failed_transactions = 0
    for transaction in txns:
        currency = str(transaction.get("currency") or "INR").strip().upper()
        if len(currency) != 3 or not currency.isalpha():
            currency = "UNKNOWN"
        total_volume_by_currency[currency] += float(transaction.get("amount", 0.0))
        transaction_status = str(transaction.get("transaction_status") or "").strip().lower()
        successful_transactions += transaction_status in successful_statuses
        failed_transactions += transaction_status in failed_statuses
    total_volume = total_volume_by_currency.get("INR", 0.0)

    # 2. Risk alerts breakdown
    alerts_cursor = db.risk_alerts.find({"user_id": user_id})
    alerts = await alerts_cursor.to_list(10000)

    analyzed_txns = [t for t in txns if t.get("risk_score") is not None]
    med_count = sum(1 for t in analyzed_txns if t.get("risk_category") == "Medium")
    high_count = sum(1 for t in analyzed_txns if t.get("risk_category") == "High")
    low_count = sum(1 for t in analyzed_txns if t.get("risk_category") == "Low")

    # 3. Investigations count
    inv_count = await db.investigations.count_documents({"user_id": user_id})
    active_inv_count = await db.investigations.count_documents({
        "user_id": user_id,
        "status": {"$in": ["Open", "Pending Review", "Under Investigation"]},
    })
    resolved_inv_count = await db.investigations.count_documents({
        "user_id": user_id,
        "status": "Resolved",
    })
    investigation_records = await db.investigations.find({"user_id": user_id}).to_list(100000)
    transaction_inv_count = sum(1 for item in investigation_records if item.get("investigation_type", "Transaction") == "Transaction")
    account_inv_count = sum(1 for item in investigation_records if item.get("investigation_type") == "Account")
    under_review_inv_count = sum(1 for item in investigation_records if item.get("status") in {"Under Review", "Under Investigation", "Pending Review"})

    # 4. Uploaded documents count
    doc_count = await db.documents.count_documents({"user_id": user_id})
    indexed_doc_count = await db.documents.count_documents({"user_id": user_id, "status": "indexed"})
    import_events = await db.audit_logs.find({
        "user_id": user_id,
        "action": {"$in": ["transaction.csv_imported", "transaction.demo_imported"]},
    }).to_list(None)
    duplicate_records = sum(
        int((event.get("changes") or {}).get("skipped_duplicates", 0))
        for event in import_events
    )
    invalid_records = sum(
        int((event.get("changes") or {}).get("invalid_count", 0))
        for event in import_events
    )

    return DashboardSummaryResponse(
        total_transactions=total_tx,
        analyzed_transactions=len(analyzed_txns),
        successful_transactions=successful_transactions,
        failed_transactions=failed_transactions,
        flagged_transactions=len(alerts),
        low_risk_count=low_count,
        medium_risk_count=med_count,
        high_risk_count=high_count,
        total_investigations=inv_count,
        active_investigations=active_inv_count,
        resolved_investigations=resolved_inv_count,
        uploaded_documents=doc_count,
        indexed_documents=indexed_doc_count,
        total_volume=total_volume,
        total_volume_by_currency=dict(total_volume_by_currency),
        duplicate_records=duplicate_records,
        invalid_records=invalid_records,
        total_risk_alerts=len(alerts),
        transaction_level_investigations=transaction_inv_count,
        account_level_investigations=account_inv_count,
        open_investigations=active_inv_count,
        under_review_investigations=under_review_inv_count,
    )

@router.get("/charts", response_model=DashboardChartsResponse)
async def get_dashboard_charts(
    start_date: str | None = Query(default=None), end_date: str | None = Query(default=None),
    current_user: dict = Depends(get_current_user),
):
    for field, value in (("start_date", start_date), ("end_date", end_date)):
        if value:
            try:
                datetime.strptime(value, "%Y-%m-%d")
            except ValueError:
                raise HTTPException(status_code=422, detail=f"{field} must use YYYY-MM-DD format.")
    if start_date and end_date and start_date > end_date:
        raise HTTPException(status_code=422, detail="start_date must be on or before end_date.")
    db = get_database()
    user_id = str(current_user["_id"])

    tx_cursor = db.transactions.find({"user_id": user_id}).sort("transaction_date", 1)
    txns = await tx_cursor.to_list(10000)

    alert_cursor = db.risk_alerts.find({"user_id": user_id})
    alerts = await alert_cursor.to_list(10000)

    # 1. Risk distribution from persisted rule-engine assessments.
    med_count = sum(1 for t in txns if t.get("risk_category") == "Medium")
    high_count = sum(1 for t in txns if t.get("risk_category") == "High")
    low_count = sum(1 for t in txns if t.get("risk_category") == "Low")

    risk_dist = [
        {"name": "Low", "value": low_count, "color": "#16A34A"},
        {"name": "Medium", "value": med_count, "color": "#D97706"},
        {"name": "High", "value": high_count, "color": "#DC2626"},
    ]

    # Account availability is based on the full authenticated user's ledger.
    account_all = defaultdict(list)
    for txn in txns:
        account_all[str(txn.get("account_id") or "Unknown")].append(txn)
    accounts = []
    for account_id, account_txns in sorted(account_all.items()):
        dates = sorted(str(txn.get("transaction_date") or "")[:10] for txn in account_txns if txn.get("transaction_date"))
        first = dates[0] if dates else None
        last = dates[-1] if dates else None
        try:
            sufficient_history = bool(first and last and (datetime.strptime(last, "%Y-%m-%d") - datetime.strptime(first, "%Y-%m-%d")).days >= 14)
        except ValueError:
            sufficient_history = False
        accounts.append({"account_id": account_id, "transaction_count": len(account_txns), "first_transaction_date": first, "last_transaction_date": last, "has_sufficient_history": sufficient_history})

    # Account comparison series use only records within the requested date range.
    filtered_txns = [txn for txn in txns if (not start_date or str(txn.get("transaction_date") or "")[:10] >= start_date) and (not end_date or str(txn.get("transaction_date") or "")[:10] <= end_date)]
    account_counts = defaultdict(int)
    amount_by_account_currency = defaultdict(float)
    account_risk_counts = defaultdict(lambda: {"low": 0, "medium": 0, "high": 0, "unscored": 0})
    account_scores_by_date = defaultdict(lambda: {"total_score": 0.0, "count": 0})
    frequency_by_date = defaultdict(int)
    for txn in filtered_txns:
        account_id = str(txn.get("account_id") or "Unknown")
        account_counts[account_id] += 1
        currency = str(txn.get("currency") or "INR").strip().upper()
        if len(currency) != 3 or not currency.isalpha(): currency = "UNKNOWN"
        amount_by_account_currency[(account_id, currency)] += float(txn.get("amount") or 0)
        category = txn.get("risk_category")
        if txn.get("risk_score") is not None and category in ("Low", "Medium", "High"):
            account_risk_counts[account_id][category.lower()] += 1
            date_str = str(txn.get("transaction_date") or "")[:10]
            try:
                datetime.strptime(date_str, "%Y-%m-%d")
                score_group = account_scores_by_date[(date_str, account_id)]
                score_group["total_score"] += float(txn["risk_score"])
                score_group["count"] += 1
            except ValueError:
                pass
        else:
            account_risk_counts[account_id]["unscored"] += 1
        date_str = str(txn.get("transaction_date") or "")[:10]
        try:
            datetime.strptime(date_str, "%Y-%m-%d")
            frequency_by_date[(date_str, account_id)] += 1
        except ValueError:
            pass
    account_transaction_volume = [{"account_id": account_id, "count": account_counts[account_id]} for account_id in sorted(account_counts)]
    account_amount_comparison = [{"account_id": account_id, "currency": currency, "total_amount": round(amount, 2)} for (account_id, currency), amount in sorted(amount_by_account_currency.items())]
    account_risk_distribution = [{"account_id": account_id, **account_risk_counts[account_id]} for account_id in sorted(account_counts)]
    account_risk_score_trends = [{"date": date, "account_id": account_id, "average_score": round(values["total_score"] / values["count"], 1), "transaction_count": values["count"]} for (date, account_id), values in sorted(account_scores_by_date.items())]
    account_transaction_frequency = [{"date": date, "account_id": account_id, "count": count} for (date, account_id), count in sorted(frequency_by_date.items())]

    # 2. Daily volume, activity timeline, and actual score trend.
    daily_vol = defaultdict(lambda: {"amount": 0.0, "count": 0})
    daily_activity = defaultdict(lambda: {"low": 0, "medium": 0, "high": 0})
    category_volume = defaultdict(lambda: {"count": 0, "volume": 0.0})
    transaction_type_counts = defaultdict(int)
    risk_scores_by_date = defaultdict(lambda: {"total_score": 0.0, "count": 0})
    alerts_by_date = defaultdict(int)
    for alert in alerts:
        alert_date = str(alert.get("transaction_date") or alert.get("created_at") or "")[:10]
        if alert_date:
            alerts_by_date[alert_date] += 1

    for t in txns:
        date_str = str(t.get("transaction_date", ""))[:10]
        amt = float(t.get("amount", 0.0))
        currency = str(t.get("currency") or "INR").strip().upper()
        transaction_type = str(t.get("transaction_type") or "Other").strip().title()
        transaction_type_counts[transaction_type or "Other"] += 1
        if date_str:
            if currency == "INR":
                daily_vol[date_str]["amount"] += amt
                daily_vol[date_str]["count"] += 1

            category = t.get("risk_category")
            if category in ("Low", "Medium", "High"):
                key = category.lower()
                daily_activity[date_str][key] += 1
                category_volume[category]["count"] += 1
                if currency == "INR":
                    category_volume[category]["volume"] += amt
                score = t.get("risk_score")
                if score is not None:
                    risk_scores_by_date[date_str]["total_score"] += float(score)
                    risk_scores_by_date[date_str]["count"] += 1

    # Format sorted daily volume (last 14 dates)
    sorted_dates = sorted(daily_vol.keys())[-14:]
    daily_vol_list = [
        {"date": d[5:], "amount": round(daily_vol[d]["amount"], 2), "count": daily_vol[d]["count"]}
        for d in sorted_dates
    ]

    # Format sorted timeline
    timeline_list = [
        {
            "date": d[5:],
            "low": daily_activity[d]["low"],
            "medium": daily_activity[d]["medium"],
            "high": daily_activity[d]["high"],
        }
        for d in sorted_dates
    ]

    # Category comparison
    cat_comp_list = [
        {"category": "Low", "count": category_volume["Low"]["count"], "volume": round(category_volume["Low"]["volume"], 2)},
        {"category": "Medium", "count": category_volume["Medium"]["count"], "volume": round(category_volume["Medium"]["volume"], 2)},
        {"category": "High", "count": category_volume["High"]["count"], "volume": round(category_volume["High"]["volume"], 2)},
    ]

    risk_score_dates = sorted(risk_scores_by_date.keys())[-14:]
    risk_score_trend = [
        {
            "date": date_str,
            "average_score": round(
                risk_scores_by_date[date_str]["total_score"] / risk_scores_by_date[date_str]["count"],
                1,
            ),
            "alert_count": alerts_by_date[date_str],
        }
        for date_str in risk_score_dates
    ]
    transaction_type_distribution = [
        {"type": transaction_type, "count": count}
        for transaction_type, count in sorted(transaction_type_counts.items())
    ]

    return DashboardChartsResponse(
        risk_distribution=risk_dist,
        daily_volume=daily_vol_list,
        activity_timeline=timeline_list,
        category_comparison=cat_comp_list,
        risk_score_trend=risk_score_trend,
        transaction_type_distribution=transaction_type_distribution,
        accounts=accounts,
        account_transaction_volume=account_transaction_volume,
        account_amount_comparison=account_amount_comparison,
        account_risk_distribution=account_risk_distribution,
        account_risk_score_trends=account_risk_score_trends,
        account_transaction_frequency=account_transaction_frequency,
    )
