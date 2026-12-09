from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Query

from app.config import settings
from app.database import _mongo_tls_options, db_manager, get_database
from app.serialization import serialize_database_value
from app.services.auth_service import get_current_user

router = APIRouter(prefix="/audit", tags=["Audit Trail"])


def _classify_event(action: str, entity_type: str, changes: Dict[str, Any]) -> tuple[str, str]:
    act = (action or "").lower()
    ent = (entity_type or "").lower()

    if "failed" in act or "error" in act or "rejected" in act:
        status = "failed"
    elif any(term in act for term in ("role_updated", "deleted", "dismissed", "logout")):
        status = "warning"
    else:
        status = "success"

    if act.startswith("auth.") or ent == "user":
        category = "auth"
    elif "encrypt" in act or "decrypt" in act or "reindex" in act or "encryption" in changes:
        category = "encryption"
    elif any(term in act for term in ("imported", "demo_loaded", "indexed", "uploaded")) or ent in (
        "transaction_import",
        "document_import",
        "demo_import",
    ):
        category = "upload"
    elif act.startswith("risk.") or ent in ("risk_analysis", "risk_alert", "risk_rule"):
        category = "risk"
    elif act.startswith("report.") or ent == "transaction_report":
        category = "report"
    elif ent == "investigation" or act.startswith("investigation."):
        category = "investigation"
    else:
        category = "system"

    return category, status


async def _load_actor_map(database, user_ids: set[str]) -> Dict[str, Dict[str, Any]]:
    actors: Dict[str, Dict[str, Any]] = {}
    for uid in user_ids:
        if not uid:
            continue
        user = await database.users.find_one({"_id": uid})
        if user:
            actors[uid] = {
                "actor_name": user.get("full_name") or "Unknown User",
                "actor_email": user.get("email"),
                "actor_role": user.get("role") or "risk_analyst",
            }
    return actors


def _enrich_events(events: list[Dict[str, Any]], actors: Dict[str, Dict[str, Any]]) -> list[Dict[str, Any]]:
    enriched: list[Dict[str, Any]] = []
    for event in events:
        item = dict(event)
        uid = item.get("user_id")
        changes = item.get("changes") if isinstance(item.get("changes"), dict) else {}
        category, status = _classify_event(item.get("action", ""), item.get("entity_type", ""), changes)
        actor = actors.get(str(uid)) if uid else None
        item["category"] = category
        item["status"] = status
        item["actor_name"] = actor["actor_name"] if actor else ("Unauthenticated Request" if uid is None else "System / Deleted User")
        item["actor_email"] = actor["actor_email"] if actor else None
        item["actor_role"] = actor["actor_role"] if actor else ("unauthenticated" if uid is None else "system")
        enriched.append(item)
    return enriched


@router.get("/security-summary")
async def get_security_summary(current_user: dict = Depends(get_current_user)):
    database = get_database()
    current_user_id = str(current_user["_id"])
    query = {} if current_user.get("role") == "admin" else {"user_id": current_user_id}
    events = await database.audit_logs.find(query).sort("timestamp", -1).limit(500).to_list(500)
    enriched = _enrich_events(events, {})

    counts = {
        "total": len(enriched),
        "auth": sum(1 for e in enriched if e["category"] == "auth"),
        "encryption": sum(1 for e in enriched if e["category"] == "encryption"),
        "upload": sum(1 for e in enriched if e["category"] == "upload"),
        "risk": sum(1 for e in enriched if e["category"] == "risk"),
        "report": sum(1 for e in enriched if e["category"] == "report"),
        "failed": sum(1 for e in enriched if e["status"] == "failed"),
    }

    return {
        "storage_mode": "Local Resilient Store" if db_manager.using_fallback else "MongoDB Native",
        "storage_encryption": "AES-256-GCM",
        "encryption_configured": bool(settings.DATA_ENCRYPTION_KEY),
        "jwt_algorithm": settings.JWT_ALGORITHM,
        "access_token_expire_minutes": settings.ACCESS_TOKEN_EXPIRE_MINUTES,
        "refresh_token_expire_days": settings.REFRESH_TOKEN_EXPIRE_DAYS,
        "mongodb_tls_enabled": bool(_mongo_tls_options()),
        "event_counts": counts,
    }


@router.get("/")
async def list_audit_events(
    entity_type: Optional[str] = None,
    entity_id: Optional[str] = None,
    user_id: Optional[str] = None,
    category: Optional[str] = None,
    limit: int = Query(100, ge=1, le=500),
    skip: int = Query(0, ge=0),
    current_user: dict = Depends(get_current_user),
):
    current_user_id = str(current_user["_id"])
    query: Dict[str, Any] = {}
    if current_user.get("role") == "admin":
        if user_id:
            query["user_id"] = user_id
    else:
        if user_id and user_id != current_user_id:
            raise HTTPException(status_code=403, detail="Audit history is restricted to your own account.")
        query["user_id"] = current_user_id
    if entity_type:
        query["entity_type"] = entity_type
    if entity_id:
        query["entity_id"] = entity_id

    database = get_database()
    if category and category.lower() != "all":
        all_events = await database.audit_logs.find(query).sort("timestamp", -1).limit(500).to_list(500)
        actor_ids = {str(e["user_id"]) for e in all_events if e.get("user_id")}
        actors = await _load_actor_map(database, actor_ids)
        filtered = [
            item
            for item in _enrich_events(all_events, actors)
            if item["category"] == category.lower()
        ]
        page_items = filtered[skip:skip + limit]
        return {"events": serialize_database_value(page_items), "total": len(filtered)}

    events = await database.audit_logs.find(query).sort("timestamp", -1).skip(skip).limit(limit).to_list(limit)
    total = await database.audit_logs.count_documents(query)
    actor_ids = {str(e["user_id"]) for e in events if e.get("user_id")}
    actors = await _load_actor_map(database, actor_ids)
    return {"events": serialize_database_value(_enrich_events(events, actors)), "total": total}
