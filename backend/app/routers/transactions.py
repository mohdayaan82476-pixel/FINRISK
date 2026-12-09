import uuid
from datetime import datetime
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile, File
from fastapi.responses import FileResponse
from pymongo.errors import DuplicateKeyError
from app.config import settings
from app.database import get_database
from app.schemas.schemas import (
    TransactionCreate,
    TransactionResponse,
    TransactionImportResponse,
)
from app.serialization import serialize_database_value
from app.services.auth_service import get_current_user, get_current_analyst
from app.services.transaction_service import TransactionService
from app.services.audit_service import record_audit_event

router = APIRouter(prefix="/transactions", tags=["Transactions"])
MAX_CSV_BYTES = 25 * 1024 * 1024

@router.post("/upload", response_model=TransactionImportResponse)
async def upload_transactions_csv(
    file: UploadFile = File(...),
    current_user: dict = Depends(get_current_analyst),
):
    if not (file.filename or "").lower().endswith(".csv"):
        raise HTTPException(status_code=400, detail="Only CSV files (.csv) are supported for transaction imports.")

    content = await file.read(MAX_CSV_BYTES + 1)
    if len(content) > MAX_CSV_BYTES:
        raise HTTPException(status_code=413, detail="CSV file exceeds the 25 MB upload limit.")
    try:
        text = content.decode("utf-8")
    except UnicodeDecodeError:
        text = content.decode("latin-1")

    service = TransactionService()
    user_id = str(current_user["_id"])
    result = await service.import_csv_file(text, user_id)
    await record_audit_event(
        user_id,
        "transaction.csv_imported",
        "transaction_import",
        changes={
            "total_processed": result["total_processed"],
            "imported_count": result["imported_count"],
            "skipped_duplicates": result["skipped_duplicates"],
            "invalid_count": result["invalid_count"],
        },
    )
    return result

@router.post("/load-demo", response_model=TransactionImportResponse)
async def load_demo_dataset(current_user: dict = Depends(get_current_analyst)):
    service = TransactionService()
    user_id = str(current_user["_id"])
    result = await service.load_demo_transactions(user_id)
    await record_audit_event(
        user_id,
        "transaction.demo_imported",
        "transaction_import",
        changes={
            "total_processed": result["total_processed"],
            "imported_count": result["imported_count"],
            "skipped_duplicates": result["skipped_duplicates"],
            "invalid_count": result["invalid_count"],
        },
    )
    return result

@router.get("/sample-csv")
async def download_sample_csv():
    sample_path = settings.SAMPLE_DATA_DIR / "sample_transactions.csv"
    if not sample_path.exists():
        sample_path = settings.BASE_DIR.parent / "sample_data" / "sample_transactions.csv"
    if not sample_path.exists():
        raise HTTPException(status_code=404, detail="Sample CSV not found on server.")

    return FileResponse(
        path=str(sample_path),
        filename="sample_transactions.csv",
        media_type="text/csv",
    )

@router.post("/", response_model=TransactionResponse)
async def create_transaction(
    data: TransactionCreate,
    current_user: dict = Depends(get_current_analyst),
):
    db = get_database()
    user_id = str(current_user["_id"])

    # Strict amount validation
    if data.amount <= 0.0:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid transaction amount ₹{data.amount}. Amount must be strictly greater than zero.",
        )

    # Check duplicate ID
    existing = await db.transactions.find_one({"user_id": user_id, "transaction_id": data.transaction_id})
    if existing:
        raise HTTPException(
            status_code=400,
            detail=f"Transaction with ID '{data.transaction_id}' already exists in your ledger.",
        )

    now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
    doc = {
        "transaction_id": data.transaction_id,
        "account_id": data.account_id,
        "transaction_date": data.transaction_date,
        "amount": float(data.amount),
        "transaction_type": data.transaction_type.lower(),
        "merchant": data.merchant or "Unknown",
        "location": data.location or "Online",
        "description": data.description,
        "user_id": user_id,
        "created_at": now_str,
    }
    for field in ("customer_id", "currency", "beneficiary_id", "channel", "transaction_status"):
        value = getattr(data, field)
        if value is not None:
            doc[field] = value

    try:
        res = await db.transactions.insert_one(doc)
    except DuplicateKeyError as error:
        raise HTTPException(
            status_code=409,
            detail=f"Transaction with ID '{data.transaction_id}' already exists in your ledger.",
        ) from error
    doc["id"] = str(res.inserted_id)

    # Automatically analyze transaction for risk
    service = TransactionService()
    await service.risk_engine.analyze_user_transactions(user_id)
    doc = await db.transactions.find_one({"user_id": user_id, "transaction_id": data.transaction_id})
    await record_audit_event(user_id, "transaction.created", "transaction", data.transaction_id)

    return TransactionResponse(**serialize_database_value(doc))

@router.get("/")
async def list_transactions(
    search: Optional[str] = None,
    transaction_type: Optional[str] = None,
    account_id: Optional[str] = None,
    limit: int = Query(50, ge=1, le=500),
    skip: int = Query(0, ge=0),
    current_user: dict = Depends(get_current_user),
):
    db = get_database()
    user_id = str(current_user["_id"])

    query = {"user_id": user_id}

    if transaction_type and transaction_type.lower() != "all":
        query["transaction_type"] = transaction_type.lower()

    if account_id:
        query["account_id"] = account_id

    if search:
        search_rgx = {"$regex": search, "$options": "i"}
        query["$or"] = [
            {"transaction_id": search_rgx},
            {"customer_id": search_rgx},
            {"account_id": search_rgx},
            {"beneficiary_id": search_rgx},
            {"merchant": search_rgx},
            {"description": search_rgx},
            {"location": search_rgx},
            {"channel": search_rgx},
        ]

    cursor = db.transactions.find(query).sort("transaction_date", -1).skip(skip).limit(limit)
    items = await cursor.to_list(limit)
    total = await db.transactions.count_documents(query)

    return {"transactions": serialize_database_value(items), "total": total}

@router.get("/{transaction_id}", response_model=TransactionResponse)
async def get_transaction(
    transaction_id: str,
    current_user: dict = Depends(get_current_user),
):
    db = get_database()
    user_id = str(current_user["_id"])

    txn = await db.transactions.find_one({"user_id": user_id, "transaction_id": transaction_id})
    if not txn:
        raise HTTPException(status_code=404, detail="Transaction not found or unauthorized.")

    txn["id"] = str(txn.get("_id", txn.get("transaction_id")))
    return TransactionResponse(**txn)
