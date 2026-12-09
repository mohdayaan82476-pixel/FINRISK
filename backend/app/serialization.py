from collections.abc import Mapping
from typing import Any

from bson import ObjectId


def serialize_database_value(value: Any) -> Any:
    if isinstance(value, ObjectId):
        return str(value)
    if isinstance(value, Mapping):
        serialized = {
            key: serialize_database_value(item)
            for key, item in value.items()
            if key != "_id"
        }
        if "_id" in value:
            serialized.setdefault("id", str(value["_id"]))
        return serialized
    if isinstance(value, (list, tuple)):
        return [serialize_database_value(item) for item in value]
    return value
