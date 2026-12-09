import uuid
from datetime import datetime, timezone
from typing import Any, Optional

from app.database import get_database


async def record_audit_event(
    user_id: Optional[str],
    action: str,
    entity_type: str,
    entity_id: Optional[str] = None,
    changes: Optional[dict[str, Any]] = None,
) -> None:
    database = get_database()
    if database is None:
        raise RuntimeError("The audit log database is unavailable.")

    await database.audit_logs.insert_one({
        "event_id": f"AUD-{uuid.uuid4().hex[:12].upper()}",
        "user_id": user_id,
        "action": action,
        "entity_type": entity_type,
        "entity_id": entity_id,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "changes": changes or {},
    })
