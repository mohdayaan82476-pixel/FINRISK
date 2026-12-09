from collections import Counter, defaultdict
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from app.config import settings
from app.database import get_database
from app.services.auth_service import get_current_user
from app.services.rag_service import rag_service
from app.services.report_service import ReportService
from app.services.audit_service import record_audit_event

router = APIRouter(prefix="/reports", tags=["Reports"])

RULE_REASON_TAG_MAP = {
    "RULE-HIGH-AMOUNT": "Amount Anomaly",
    "RULE-RAPID-SUCCESSION": "Velocity Spike",
    "RULE-FREQUENT-TRANSFERS": "Daily Velocity",
    "RULE-UNUSUAL-TIMING": "Off-Hours",
    "RULE-REPEATED-TXN": "Repeated Txn",
    "RULE-DATA-INCONSISTENCY": "Incomplete Data",
    "RULE-HIGH-RISK-VENDOR": "High-Risk Vendor",
}

MITIGATION_BY_RULE = {
    "RULE-HIGH-AMOUNT": "Initiate Enhanced Due Diligence (EDD) on high-value transfers above threshold: verify source of funds, commercial invoices, and beneficiary registration.",
    "RULE-RAPID-SUCCESSION": "Review rapid multi-transaction bursts within 15-minute windows for automated card testing, account takeover, or structuring (smurfing); consider temporary velocity throttling.",
    "RULE-FREQUENT-TRANSFERS": "Inspect elevated single-day transaction counts against the customer's 30-day historical turnover baseline and confirm legitimate operational volume.",
    "RULE-UNUSUAL-TIMING": "Corroborate nocturnal (23:00-05:00) transfers with device fingerprint, IP geolocation, and step-up MFA confirmation records.",
    "RULE-REPEATED-TXN": "Verify repeated identical-amount debits to the same merchant within 24 hours to rule out duplicate gateway retries or unauthorized recurring billing.",
    "RULE-DATA-INCONSISTENCY": "Remediate incomplete transaction metadata (missing merchant, narration, or location) before closing review cases to preserve audit completeness.",
    "RULE-HIGH-RISK-VENDOR": "Escalate watchlisted vendor or beneficiary transfers for counterparty screening, sanctions verification, and source-of-wealth corroboration.",
}


def _extract_reason_tags(triggered_rules: list[dict]) -> list[str]:
    tags: list[str] = []
    for rule in triggered_rules or []:
        rid = str(rule.get("rule_id") or "")
        label = RULE_REASON_TAG_MAP.get(rid) or str(rule.get("rule_name") or rid or "Risk Indicator")
        if label not in tags:
            tags.append(label)
    return tags


@router.get("/compliance-summary")
async def download_compliance_summary_report(current_user: dict = Depends(get_current_user)):
    db = get_database()
    user_id = str(current_user["_id"])

    txns = await db.transactions.find({"user_id": user_id}).to_list(10000)
    alerts = await db.risk_alerts.find({"user_id": user_id}).sort("risk_score", -1).to_list(10000)
    indexed_docs = await db.documents.count_documents({"user_id": user_id, "status": "indexed"})

    volume_by_currency: dict[str, float] = defaultdict(float)
    for txn in txns:
        cur = str(txn.get("currency") or "INR").strip().upper()
        if len(cur) != 3 or not cur.isalpha():
            cur = "UNKNOWN"
        volume_by_currency[cur] += float(txn.get("amount") or 0.0)

    analyzed = [t for t in txns if t.get("risk_score") is not None]
    summary = {
        "total_transactions": len(txns),
        "analyzed_transactions": len(analyzed),
        "high_risk_count": sum(1 for t in analyzed if t.get("risk_category") == "High"),
        "medium_risk_count": sum(1 for t in analyzed if t.get("risk_category") == "Medium"),
        "low_risk_count": sum(1 for t in analyzed if t.get("risk_category") == "Low"),
        "flagged_transactions": len(alerts),
        "indexed_documents": indexed_docs,
        "total_volume": volume_by_currency.get("INR", 0.0),
        "total_volume_by_currency": dict(volume_by_currency),
    }

    txn_lookup = {t.get("transaction_id"): t for t in txns if t.get("transaction_id")}
    sorted_alerts = sorted(alerts, key=lambda a: int(a.get("risk_score") or 0), reverse=True)
    top_flagged = []
    rule_counts: Counter[str] = Counter()

    for alert in sorted_alerts[:10]:
        tx_id = alert.get("transaction_id")
        txn = txn_lookup.get(tx_id, {})
        rules = alert.get("triggered_rules") or txn.get("risk_triggered_rules") or []
        for rule in rules:
            if rule.get("rule_id"):
                rule_counts[str(rule["rule_id"])] += 1
        top_flagged.append({
            "transaction_id": tx_id,
            "account_id": alert.get("account_id") or txn.get("account_id"),
            "amount": alert.get("amount", txn.get("amount", 0.0)),
            "currency": alert.get("currency") or txn.get("currency") or "INR",
            "risk_score": alert.get("risk_score", 0),
            "risk_category": alert.get("risk_category", "Medium"),
            "reason_tags": _extract_reason_tags(rules),
        })

    for alert in sorted_alerts[10:]:
        for rule in alert.get("triggered_rules") or []:
            if rule.get("rule_id"):
                rule_counts[str(rule["rule_id"])] += 1

    # Generate AI mitigation recommendations if Gemini is configured; fall back cleanly to deterministic playbook
    mitigation_recommendations: list[str] = []
    recommendation_source = "Deterministic Compliance Playbook"
    if settings.GEMINI_API_KEY.strip() and top_flagged:
        try:
            prompt = (
                "Provide 4 concise, non-accusatory financial risk mitigation recommendations as plain numbered lines "
                "(no markdown bolding) based strictly on this scan summary:\n"
                f"Total transactions scanned: {summary['total_transactions']}, High risk: {summary['high_risk_count']}, "
                f"Flagged alerts: {summary['flagged_transactions']}, Rule trigger counts: {dict(rule_counts)}.\n"
                "Top flagged items: "
                + "; ".join(
                    f"{item['transaction_id']} ({item['risk_category']} {item['risk_score']}/100, tags: {', '.join(item['reason_tags'])})"
                    for item in top_flagged[:5]
                )
            )
            ai_text = await rag_service._generate_text(prompt)
            parsed_lines = [
                line.lstrip("0123456789.-*• ").strip()
                for line in ai_text.splitlines()
                if line.strip()
            ]
            if parsed_lines:
                mitigation_recommendations = parsed_lines[:5]
                recommendation_source = f"Gemini AI ({settings.GEMINI_MODEL}) + Rule Context"
        except Exception:
            mitigation_recommendations = []

    if not mitigation_recommendations:
        for rule_id, _count in rule_counts.most_common():
            if rule_id in MITIGATION_BY_RULE:
                mitigation_recommendations.append(MITIGATION_BY_RULE[rule_id])
        if not mitigation_recommendations:
            mitigation_recommendations.append(
                "Maintain periodic deterministic rule scans and review any new High or Medium alerts within 48 hours per AML/CFT SOP."
            )
        if summary["high_risk_count"] > 0:
            mitigation_recommendations.append(
                f"Prioritize formal Investigation Case creation for the {summary['high_risk_count']} High-Risk transaction(s) and attach supporting compliance documents."
            )

    pdf_buffer = ReportService.generate_compliance_summary_pdf(
        summary=summary,
        top_flagged=top_flagged,
        mitigation_recommendations=mitigation_recommendations,
        recommendation_source=recommendation_source,
        actor_info={
            "full_name": current_user.get("full_name"),
            "role": current_user.get("role"),
        },
    )
    filename = f"FinRisk_Compliance_Summary_{datetime.utcnow().strftime('%Y-%m-%d')}.pdf"
    await record_audit_event(
        user_id,
        "report.compliance_summary_exported",
        "compliance_report",
        filename,
        changes={
            "total_transactions": summary["total_transactions"],
            "high_risk_count": summary["high_risk_count"],
            "flagged_transactions": summary["flagged_transactions"],
        },
    )
    return StreamingResponse(
        pdf_buffer,
        media_type="application/pdf",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )

async def _get_transaction_citations(db, user_id: str, transaction_id: str):
    cursor = db.chat_history.find({"user_id": user_id, "role": "assistant"})
    history = await cursor.to_list(10000)
    citations = []
    seen = set()

    for message in history:
        evidence = message.get("supporting_evidence") or {}
        cited_transactions = evidence.get("transactions") or []
        is_related = (
            evidence.get("transaction_id") == transaction_id
            or any(item.get("transaction_id") == transaction_id for item in cited_transactions)
        )
        if not is_related:
            continue

        for citation in message.get("citations") or []:
            document_name = citation.get("document_name")
            page_number = citation.get("page_number")
            if not document_name or page_number is None:
                continue
            key = (str(document_name), str(page_number), str(citation.get("chunk_id", "")))
            if key in seen:
                continue
            seen.add(key)
            citations.append({
                "document_name": document_name,
                "page_number": page_number,
                "content": citation.get("content", ""),
            })

    return citations

async def _get_investigation_history(db, user_id: str, investigation_id: str):
    cursor = db.audit_logs.find({
        "user_id": user_id,
        "entity_type": "investigation",
        "entity_id": investigation_id,
    }).sort("timestamp", 1)
    events = await cursor.to_list(500)
    return [
        {
            "action": event.get("action", "updated"),
            "timestamp": event.get("timestamp", ""),
            "changes": event.get("changes") or {},
        }
        for event in events
    ]

@router.get("/investigation/{investigation_id}")
async def download_investigation_report(
    investigation_id: str,
    current_user: dict = Depends(get_current_user),
):
    db = get_database()
    user_id = str(current_user["_id"])

    inv = await db.investigations.find_one({
        "user_id": user_id,
        "$or": [{"investigation_id": investigation_id}, {"_id": investigation_id}],
    })
    if not inv:
        raise HTTPException(status_code=404, detail="Investigation case not found.")

    evidence_ids = inv.get("evidence_document_ids") or []
    evidence_docs = await db.documents.find({"user_id": user_id, "document_id": {"$in": evidence_ids}}).to_list(len(evidence_ids)) if evidence_ids else []
    inv["evidence_documents"] = evidence_docs
    inv["history"] = await _get_investigation_history(db, user_id, inv.get("investigation_id", investigation_id))
    if inv.get("investigation_type", "Transaction") == "Account":
        transaction_ids = list(dict.fromkeys(inv.get("transaction_ids") or []))
        alert_ids = list(dict.fromkeys(inv.get("alert_ids") or []))
        transactions = await db.transactions.find({"user_id": user_id, "account_id": inv.get("account_id"), "transaction_id": {"$in": transaction_ids}}).to_list(len(transaction_ids)) if transaction_ids else []
        alerts = await db.risk_alerts.find({"user_id": user_id, "account_id": inv.get("account_id"), "alert_id": {"$in": alert_ids}}).to_list(len(alert_ids)) if alert_ids else []
        if len(transactions) != len(transaction_ids):
            raise HTTPException(status_code=404, detail="One or more linked account transactions could not be found.")
        citations = []
        seen_citations = set()
        for tx_id in transaction_ids:
            for citation in await _get_transaction_citations(db, user_id, tx_id):
                key = (citation.get("document_name"), citation.get("page_number"), citation.get("content"))
                if key not in seen_citations:
                    seen_citations.add(key)
                    citations.append(citation)
        pdf_buffer = ReportService.generate_account_investigation_pdf(inv, transactions, alerts, citations)
        audit_changes = {"citation_count": len(citations), "transaction_count": len(transactions), "investigation_type": "Account"}
    else:
        tx_id = inv.get("transaction_id")
        txn = await db.transactions.find_one({"user_id": user_id, "transaction_id": tx_id})
        if not txn:
            raise HTTPException(status_code=404, detail=f"Transaction '{tx_id}' linked to this investigation was not found.")
        alert = await db.risk_alerts.find_one({"user_id": user_id, "transaction_id": tx_id})
        citations = await _get_transaction_citations(db, user_id, tx_id)
        pdf_buffer = ReportService.generate_investigation_pdf(inv, txn, alert or {}, citations)
        audit_changes = {"citation_count": len(citations), "transaction_id": tx_id, "investigation_type": "Transaction"}
    filename = f"FinRisk_Audit_Report_{inv.get('investigation_id')}.pdf"
    await record_audit_event(
        user_id,
        "report.generated",
        "investigation",
        inv.get("investigation_id"),
        changes=audit_changes,
    )

    return StreamingResponse(
        pdf_buffer,
        media_type="application/pdf",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )

@router.get("/transaction/{transaction_id}")
async def download_transaction_report(
    transaction_id: str,
    current_user: dict = Depends(get_current_user),
):
    db = get_database()
    user_id = str(current_user["_id"])

    txn = await db.transactions.find_one({"user_id": user_id, "transaction_id": transaction_id})
    if not txn:
        raise HTTPException(status_code=404, detail="Transaction not found.")

    alert = await db.risk_alerts.find_one({"user_id": user_id, "transaction_id": transaction_id})

    inv = await db.investigations.find_one({"user_id": user_id, "transaction_id": transaction_id})
    if not inv:
        inv = {
            "investigation_id": "No investigation opened",
            "transaction_id": transaction_id,
            "account_id": txn.get("account_id"),
        }
    else:
        inv["history"] = await _get_investigation_history(db, user_id, inv.get("investigation_id", ""))

    citations = await _get_transaction_citations(db, user_id, transaction_id)
    pdf_buffer = ReportService.generate_investigation_pdf(inv, txn, alert or {}, citations)
    filename = f"FinRisk_Txn_Audit_{transaction_id}.pdf"
    await record_audit_event(
        user_id,
        "report.generated",
        "transaction_report",
        transaction_id,
        changes={"citation_count": len(citations)},
    )

    return StreamingResponse(
        pdf_buffer,
        media_type="application/pdf",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )
