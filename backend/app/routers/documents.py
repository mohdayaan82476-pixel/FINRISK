from typing import List, Optional
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from app.database import get_database
from app.schemas.schemas import DocumentResponse
from app.services.auth_service import get_current_user, get_current_analyst
from app.services.document_service import DocumentService
from app.services.audit_service import record_audit_event

router = APIRouter(prefix="/documents", tags=["Document Intelligence"])

@router.post("/upload", response_model=DocumentResponse)
async def upload_document(
    file: UploadFile = File(...),
    doc_type: str = Form("Financial Guideline", min_length=1, max_length=64),
    current_user: dict = Depends(get_current_analyst),
):
    service = DocumentService()
    user_id = str(current_user["_id"])
    doc_record = await service.process_and_index_pdf(file=file, user_id=user_id, doc_type=doc_type)
    await record_audit_event(
        user_id,
        "document.encrypted",
        "document",
        doc_record["document_id"],
        changes={
            "filename": doc_record["filename"],
            "encryption": "AES-256-GCM",
            "status": doc_record["status"],
        },
    )
    await record_audit_event(
        user_id,
        "document.indexed",
        "document",
        doc_record["document_id"],
        changes={
            "filename": doc_record["filename"],
            "encryption": "AES-256-GCM",
            "status": doc_record["status"],
            "total_pages": doc_record["total_pages"],
            "total_chunks": doc_record["total_chunks"],
        },
    )
    return DocumentResponse(**doc_record)


@router.post("/load-demo")
async def load_demo_documents(current_user: dict = Depends(get_current_analyst)):
    service = DocumentService()
    user_id = str(current_user["_id"])
    result = await service.load_demo_documents(user_id)
    await record_audit_event(
        user_id,
        "document.demo_indexed",
        "document_import",
        changes=result,
    )
    return result

@router.get("/", response_model=List[DocumentResponse])
async def list_documents(current_user: dict = Depends(get_current_user)):
    db = get_database()
    user_id = str(current_user["_id"])
    cursor = db.documents.find({"user_id": user_id}).sort("created_at", -1)
    docs = await cursor.to_list(100)
    for d in docs:
        d["id"] = str(d.get("_id", d.get("document_id")))
    return [DocumentResponse(**d) for d in docs]

@router.get("/{document_id}/status", response_model=DocumentResponse)
async def get_document_status(
    document_id: str,
    current_user: dict = Depends(get_current_analyst),
):
    db = get_database()
    user_id = str(current_user["_id"])
    doc = await db.documents.find_one({"document_id": document_id, "user_id": user_id})
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found.")

    doc["id"] = str(doc.get("_id", doc.get("document_id")))
    return DocumentResponse(**doc)

@router.post("/{document_id}/reindex", response_model=DocumentResponse)
async def reindex_document(
    document_id: str,
    current_user: dict = Depends(get_current_analyst),
):
    user_id = str(current_user["_id"])
    document = await DocumentService().reindex_document(document_id, user_id)
    await record_audit_event(user_id, "document.decrypted", "document", document_id, changes={
        "filename": document["filename"],
        "encryption": "AES-256-GCM",
        "purpose": "reindex",
    })
    await record_audit_event(user_id, "document.reindexed", "document", document_id, changes={
        "status": document["status"],
        "encryption": "AES-256-GCM",
        "total_pages": document["total_pages"],
        "total_chunks": document["total_chunks"],
    })
    return DocumentResponse(**document)

@router.delete("/{document_id}")
async def delete_document(
    document_id: str,
    current_user: dict = Depends(get_current_analyst),
):
    service = DocumentService()
    user_id = str(current_user["_id"])
    success = await service.delete_document(document_id, user_id)
    await record_audit_event(user_id, "document.deleted", "document", document_id)
    return {"success": success, "message": f"Document '{document_id}' and all associated FAISS vectors successfully deleted."}
