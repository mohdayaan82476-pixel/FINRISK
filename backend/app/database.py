import asyncio
import json
import logging
import os
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import parse_qs, urlsplit
import motor.motor_asyncio
from pymongo import ASCENDING, DESCENDING
from pymongo.errors import DuplicateKeyError
from app.config import settings
from app.services.storage_encryption import decrypt_or_legacy, encrypt_bytes

logger = logging.getLogger("finrisk.database")


def _mongo_tls_options() -> Dict[str, Any]:
    parsed_uri = urlsplit(settings.MONGODB_URI)
    hostname = (parsed_uri.hostname or "").lower()
    is_local = hostname in {"localhost", "127.0.0.1", "::1"}
    uri_options = {
        key.lower(): value[-1].lower()
        for key, value in parse_qs(parsed_uri.query).items()
        if value
    }
    explicitly_enabled = uri_options.get("tls") == "true" or uri_options.get("ssl") == "true"
    use_tls = settings.MONGODB_TLS if settings.MONGODB_TLS is not None else (not is_local or explicitly_enabled)
    if not use_tls:
        return {}

    options: Dict[str, Any] = {
        "tls": True,
        "tlsAllowInvalidCertificates": False,
        "tlsAllowInvalidHostnames": False,
    }
    if settings.MONGODB_TLS_CA_FILE:
        options["tlsCAFile"] = str(settings.MONGODB_TLS_CA_FILE)
    return options


# In-memory / file fallback for resilient operation
class LocalAsyncCursor:
    def __init__(self, items: List[Dict[str, Any]]):
        self._items = items
        self._skip = 0
        self._limit = None

    def sort(self, key_or_list, direction=None):
        if isinstance(key_or_list, list):
            for k, d in reversed(key_or_list):
                reverse = d in (DESCENDING, -1)
                self._items.sort(key=lambda x: x.get(k, ""), reverse=reverse)
        elif isinstance(key_or_list, str):
            reverse = direction in (DESCENDING, -1)
            self._items.sort(key=lambda x: x.get(key_or_list, ""), reverse=reverse)
        return self

    def skip(self, n: int):
        self._skip = n
        return self

    def limit(self, n: int):
        self._limit = n
        return self

    async def to_list(self, length: Optional[int] = None):
        sliced = self._items[self._skip:]
        if self._limit is not None:
            sliced = sliced[:self._limit]
        if length is not None:
            sliced = sliced[:length]
        return sliced

    def __aiter__(self):
        self._iter = iter(self._items[self._skip: (self._skip + self._limit) if self._limit else None])
        return self

    async def __anext__(self):
        try:
            return next(self._iter)
        except StopIteration:
            raise StopAsyncIteration

class LocalAsyncCollection:
    def __init__(self, name: str, db_manager):
        self.name = name
        self.db_manager = db_manager

    def _matches(self, doc: Dict[str, Any], query: Dict[str, Any]) -> bool:
        if not query:
            return True
        for k, v in query.items():
            if k == "$or" and isinstance(v, list):
                if not any(self._matches(doc, cond) for cond in v):
                    return False
            elif k == "$and" and isinstance(v, list):
                if not all(self._matches(doc, cond) for cond in v):
                    return False
            elif isinstance(v, dict):
                field_val = doc.get(k)
                for op, op_val in v.items():
                    if op == "$exists" and ((k in doc) != bool(op_val)):
                        return False
                    elif op == "$gte" and not (field_val is not None and field_val >= op_val):
                        return False
                    elif op == "$lte" and not (field_val is not None and field_val <= op_val):
                        return False
                    elif op == "$gt" and not (field_val is not None and field_val > op_val):
                        return False
                    elif op == "$lt" and not (field_val is not None and field_val < op_val):
                        return False
                    elif op == "$ne" and field_val == op_val:
                        return False
                    elif op == "$in" and field_val not in op_val:
                        return False
                    elif op == "$regex":
                        import re
                        values = field_val if isinstance(field_val, list) else [field_val]
                        if not any(value is not None and re.search(str(op_val), str(value), re.IGNORECASE) for value in values):
                            return False
            else:
                if doc.get(k) != v:
                    return False
        return True

    async def find_one(self, query: Optional[Dict[str, Any]] = None):
        items = self.db_manager.get_collection_data(self.name)
        for doc in items:
            if self._matches(doc, query or {}):
                return doc.copy()
        return None

    def find(self, query: Optional[Dict[str, Any]] = None):
        items = self.db_manager.get_collection_data(self.name)
        matched = [doc.copy() for doc in items if self._matches(doc, query or {})]
        return LocalAsyncCursor(matched)

    async def count_documents(self, query: Optional[Dict[str, Any]] = None):
        items = self.db_manager.get_collection_data(self.name)
        return sum(1 for doc in items if self._matches(doc, query or {}))

    async def insert_one(self, doc: Dict[str, Any]):
        data = doc.copy()
        if "_id" not in data:
            import uuid
            data["_id"] = str(uuid.uuid4())
        for fields in self.db_manager._unique_indexes.get(self.name, []):
            index_value = tuple(data.get(field) for field in fields)
            for existing in self.db_manager.get_collection_data(self.name):
                if tuple(existing.get(field) for field in fields) == index_value:
                    raise DuplicateKeyError(f"Duplicate value for unique index on {self.name}: {fields}")
        self.db_manager.insert(self.name, data)
        class InsertResult:
            def __init__(self, id_):
                self.inserted_id = id_
        return InsertResult(data["_id"])

    async def insert_many(self, docs: List[Dict[str, Any]]):
        ids = []
        for d in docs:
            res = await self.insert_one(d)
            ids.append(res.inserted_id)
        class InsertManyResult:
            def __init__(self, ids_):
                self.inserted_ids = ids_
        return InsertManyResult(ids)

    async def update_one(self, query: Dict[str, Any], update: Dict[str, Any]):
        items = self.db_manager.get_collection_data(self.name)
        modified = 0
        for doc in items:
            if self._matches(doc, query):
                if "$set" in update:
                    original = doc.copy()
                    doc.update(update["$set"])
                else:
                    original = doc.copy()
                    doc.update(update)
                modified = 1
                try:
                    self.db_manager.save_to_disk()
                except Exception:
                    doc.clear()
                    doc.update(original)
                    raise
                break
        class UpdateResult:
            def __init__(self, m):
                self.modified_count = m
        return UpdateResult(modified)

    async def delete_one(self, query: Dict[str, Any]):
        items = self.db_manager.get_collection_data(self.name)
        deleted = 0
        for i, doc in enumerate(items):
            if self._matches(doc, query):
                items.pop(i)
                deleted = 1
                try:
                    self.db_manager.save_to_disk()
                except Exception:
                    items.insert(i, doc)
                    raise
                break
        class DeleteResult:
            def __init__(self, d):
                self.deleted_count = d
        return DeleteResult(deleted)

    async def delete_many(self, query: Dict[str, Any]):
        items = self.db_manager.get_collection_data(self.name)
        kept = []
        deleted = 0
        for doc in items:
            if self._matches(doc, query):
                deleted += 1
            else:
                kept.append(doc)
        if deleted > 0:
            original = list(items)
            self.db_manager.set_collection_data(self.name, kept)
            try:
                self.db_manager.save_to_disk()
            except Exception:
                self.db_manager.set_collection_data(self.name, original)
                raise
        class DeleteResult:
            def __init__(self, d):
                self.deleted_count = d
        return DeleteResult(deleted)

    async def create_index(self, *args, **kwargs):
        if not args:
            return "index_created"
        keys = args[0]
        fields = [key for key, _ in keys] if isinstance(keys, list) else [keys]
        if kwargs.get("unique"):
            existing_values = set()
            for item in self.db_manager.get_collection_data(self.name):
                index_value = tuple(item.get(field) for field in fields)
                if index_value in existing_values:
                    raise DuplicateKeyError(f"Duplicate values prevent unique index on {self.name}: {fields}")
                existing_values.add(index_value)
            self.db_manager._unique_indexes.setdefault(self.name, []).append(fields)
        return "index_created"

class LocalAsyncDatabase:
    def __init__(self, file_path: Path):
        self.file_path = file_path
        self._unique_indexes: Dict[str, List[List[str]]] = {}
        self._data: Dict[str, List[Dict[str, Any]]] = {
            "users": [],
            "transactions": [],
            "risk_alerts": [],
            "documents": [],
            "investigations": [],
            "chat_history": [],
            "risk_rules": [],
            "audit_logs": [],
            "auth_sessions": [],
            "login_attempts": [],
        }
        self.load_from_disk()

    def load_from_disk(self):
        if self.file_path.exists():
            try:
                plaintext, encrypted = decrypt_or_legacy(
                    self.file_path.read_bytes(),
                    "local-database",
                )
                content = json.loads(plaintext.decode("utf-8"))
                for k, v in content.items():
                    self._data[k] = v
                if not encrypted:
                    self.save_to_disk()
                logger.info("Loaded persistent local database store.")
            except Exception as e:
                logger.error("Could not load the local database file (%s).", type(e).__name__)
                raise RuntimeError("The local database file is invalid or unreadable.") from e

    def save_to_disk(self):
        temporary_path = self.file_path.with_name(f"{self.file_path.name}.{uuid.uuid4().hex}.tmp")
        try:
            self.file_path.parent.mkdir(parents=True, exist_ok=True)
            encrypted = encrypt_bytes(
                json.dumps(self._data, default=str, indent=2).encode("utf-8"),
                "local-database",
            )
            with open(temporary_path, "wb") as f:
                f.write(encrypted)
                f.flush()
                os.fsync(f.fileno())
            if os.name != "nt":
                temporary_path.chmod(0o600)
            os.replace(temporary_path, self.file_path)
        except Exception as e:
            logger.error("Error persisting the local database file (%s).", type(e).__name__)
            if temporary_path.exists():
                temporary_path.unlink()
            raise RuntimeError("Could not persist the local database.") from e

    def get_collection_data(self, name: str) -> List[Dict[str, Any]]:
        if name not in self._data:
            self._data[name] = []
        return self._data[name]

    def set_collection_data(self, name: str, items: List[Dict[str, Any]]):
        self._data[name] = items

    def insert(self, name: str, doc: Dict[str, Any]):
        if name not in self._data:
            self._data[name] = []
        self._data[name].append(doc)
        try:
            self.save_to_disk()
        except Exception:
            self._data[name].pop()
            raise

    def __getitem__(self, name: str):
        return LocalAsyncCollection(name, self)

    def get_collection(self, name: str):
        return LocalAsyncCollection(name, self)

    def __getattr__(self, name: str):
        if name.startswith("_"):
            raise AttributeError(name)
        return self[name]

class DatabaseManager:
    def __init__(self):
        self.client = None
        self.db = None
        self.is_connected = False
        self.using_fallback = False

    async def connect(self):
        try:
            logger.info("Attempting connection to MongoDB.")
            self.client = motor.motor_asyncio.AsyncIOMotorClient(
                settings.MONGODB_URI,
                serverSelectionTimeoutMS=2000,
                connectTimeoutMS=2000,
                **_mongo_tls_options(),
            )
            # Ping database to verify connection
            await self.client.admin.command('ping')
            self.db = self.client[settings.MONGODB_DB_NAME]
            self.is_connected = True
            self.using_fallback = False
            logger.info("Successfully connected to primary MongoDB server!")
        except Exception as err:
            if settings.APP_ENV.strip().lower() == "production":
                logger.error("MongoDB connection failed in production; local fallback is disabled (%s).", type(err).__name__)
                raise RuntimeError("Production database connection failed.") from err
            logger.warning(
                "MongoDB connection failed (%s); using the local JSON-persisted database.",
                type(err).__name__,
            )
            local_store_file = settings.STORAGE_DIR / "finrisk_local_db.json"
            self.db = LocalAsyncDatabase(local_store_file)
            self.is_connected = True
            self.using_fallback = True

        await self._init_indexes()
        await self._seed_default_rules()
        await self._bootstrap_admin()

    async def _init_indexes(self):
        try:
            await self.db.users.create_index("email", unique=True)
            await self.db.transactions.create_index(
                [("user_id", ASCENDING), ("transaction_id", ASCENDING)],
                unique=True,
            )
            await self.db.transactions.create_index("user_id")
            await self.db.transactions.create_index("account_id")
            await self.db.risk_alerts.create_index("alert_id")
            await self.db.risk_alerts.create_index("user_id")
            await self.db.documents.create_index("document_id")
            await self.db.investigations.create_index("investigation_id")
            await self.db.audit_logs.create_index([("user_id", ASCENDING), ("timestamp", DESCENDING)])
            await self.db.auth_sessions.create_index("refresh_token_hash", unique=True)
            await self.db.auth_sessions.create_index("expires_at", expireAfterSeconds=0)
            await self.db.login_attempts.create_index("expires_at", expireAfterSeconds=0)
            logger.info("Database indexes initialized successfully.")
        except Exception as e:
            logger.exception("Database index initialization failed.")
            raise RuntimeError("Database indexes could not be initialized.") from e

    async def _bootstrap_admin(self):
        if not settings.BOOTSTRAP_ADMIN_EMAIL or not settings.BOOTSTRAP_ADMIN_PASSWORD:
            return

        email = settings.BOOTSTRAP_ADMIN_EMAIL.strip().lower()
        existing = await self.db.users.find_one({"email": email})
        if existing:
            if existing.get("role") != "admin":
                raise RuntimeError("The configured bootstrap administrator email belongs to a non-admin account.")
            return

        from app.services.auth_service import get_password_hash

        await self.db.users.insert_one({
            "_id": f"USR-ADMIN-{uuid.uuid4().hex[:12].upper()}",
            "email": email,
            "full_name": "System Administrator",
            "hashed_password": get_password_hash(settings.BOOTSTRAP_ADMIN_PASSWORD),
            "role": "admin",
            "created_at": datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S"),
        })
        logger.info("Configured bootstrap administrator created.")

    async def _seed_default_rules(self):
        count = await self.db.risk_rules.count_documents({})
        if count == 0:
            default_rules = [
                {
                    "rule_id": "RULE-HIGH-AMOUNT",
                    "name": "High Transaction Amount",
                    "description": "Flags transactions that exceed the configured single-transaction monetary threshold.",
                    "category": "Monetary",
                    "weight": 25,
                    "is_enabled": True,
                    "parameters": {"high_amount_threshold": 50000.0},
                },
                {
                    "rule_id": "RULE-RAPID-SUCCESSION",
                    "name": "Rapid Multi-Transaction Frequency",
                    "description": "Flags accounts initiating multiple transfers within an unusually tight time window.",
                    "category": "Velocity",
                    "weight": 30,
                    "is_enabled": True,
                    "parameters": {"rapid_window_minutes": 15, "rapid_count_threshold": 3},
                },
                {
                    "rule_id": "RULE-REPEATED-TXN",
                    "name": "Repeated Identical Transactions",
                    "description": "Identifies recurring transactions of the exact same amount to the same merchant within 24 hours.",
                    "category": "Pattern",
                    "weight": 20,
                    "is_enabled": True,
                    "parameters": {"repeated_window_hours": 24},
                },
                {
                    "rule_id": "RULE-UNUSUAL-TIMING",
                    "name": "Unusual Transaction Timing",
                    "description": "Detects transactions occurring during late-night or early-morning operational hours (11 PM - 5 AM).",
                    "category": "Temporal",
                    "weight": 15,
                    "is_enabled": True,
                    "parameters": {"timing_start_hour": 23, "timing_end_hour": 5},
                },
                {
                    "rule_id": "RULE-FREQUENT-TRANSFERS",
                    "name": "High Daily Transaction Velocity",
                    "description": "Flags accounts with excessive transaction volume (> 4 operations) on a single calendar date.",
                    "category": "Velocity",
                    "weight": 15,
                    "is_enabled": True,
                    "parameters": {"daily_velocity_threshold": 4},
                },
                {
                    "rule_id": "RULE-DATA-INCONSISTENCY",
                    "name": "Data Inconsistency & Incomplete Fields",
                    "description": "Detects transactions with missing descriptions, missing merchant names, or empty location details.",
                    "category": "Data Quality",
                    "weight": 10,
                    "is_enabled": True,
                    "parameters": {},
                },
                {
                    "rule_id": "RULE-HIGH-RISK-VENDOR",
                    "name": "High-Risk Vendor / Beneficiary Watchlist",
                    "description": "Flags transactions involving watchlisted high-risk merchants, shell counterparties, or flagged beneficiary IDs.",
                    "category": "Watchlist",
                    "weight": 35,
                    "is_enabled": True,
                    "parameters": {
                        "watchlist_vendors": [
                            "Apex Bullion Exchange",
                            "Offshore Shell Holdings",
                            "Unverified Crypto Desk",
                        ],
                        "watchlist_beneficiaries": [],
                    },
                },
            ]
            await self.db.risk_rules.insert_many(default_rules)
            logger.info(f"Seeded {len(default_rules)} deterministic risk rules into database.")
        else:
            vendor_rule = await self.db.risk_rules.find_one({"rule_id": "RULE-HIGH-RISK-VENDOR"})
            if not vendor_rule:
                await self.db.risk_rules.insert_one({
                    "rule_id": "RULE-HIGH-RISK-VENDOR",
                    "name": "High-Risk Vendor / Beneficiary Watchlist",
                    "description": "Flags transactions involving watchlisted high-risk merchants, shell counterparties, or flagged beneficiary IDs.",
                    "category": "Watchlist",
                    "weight": 35,
                    "is_enabled": True,
                    "parameters": {
                        "watchlist_vendors": [
                            "Apex Bullion Exchange",
                            "Offshore Shell Holdings",
                            "Unverified Crypto Desk",
                        ],
                        "watchlist_beneficiaries": [],
                    },
                })
                logger.info("Seeded RULE-HIGH-RISK-VENDOR into existing database.")

    async def close(self):
        if self.client:
            self.client.close()
            logger.info("MongoDB connection closed.")

db_manager = DatabaseManager()

def get_database():
    return db_manager.db
