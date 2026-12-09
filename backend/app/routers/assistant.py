from typing import List
from fastapi import APIRouter, Depends
from app.config import settings
from app.database import get_database
from app.schemas.schemas import QuestionRequest, ChatMessageResponse, ClearConversationRequest
from app.services.auth_service import get_current_user, get_current_analyst
from app.services.rag_service import rag_service
from app.serialization import serialize_database_value
from app.services.audit_service import record_audit_event

router = APIRouter(prefix="/assistant", tags=["RAG AI Assistant"])

@router.get("/status")
async def assistant_status(current_user: dict = Depends(get_current_user)):
    gemini_configured = bool(settings.GEMINI_API_KEY.strip())
    qwen_configured = bool(settings.QWEN_API_KEY and settings.QWEN_API_KEY.strip())
    if qwen_configured and gemini_configured:
        mode = "dual_fast"
    elif qwen_configured:
        mode = "live_qwen"
    elif gemini_configured:
        mode = "live_gemini"
    else:
        mode = "fallback"

    return {
        "gemini_configured": gemini_configured,
        "model": settings.GEMINI_MODEL,
        "qwen_configured": qwen_configured,
        "qwen_model": settings.QWEN_MODEL,
        "mode": mode,
        "available_providers": [
            *(["auto"] if (qwen_configured and gemini_configured) else []),
            *(["qwen"] if qwen_configured else []),
            *(["gemini"] if gemini_configured else []),
        ],
    }

@router.post("/ask", response_model=ChatMessageResponse)
async def ask_assistant(
    request: QuestionRequest,
    current_user: dict = Depends(get_current_user),
):
    user_id = str(current_user["_id"])
    response = await rag_service.generate_response(
        question=request.question,
        user_id=user_id,
        transaction_id=request.transaction_id,
        account_id=request.account_id,
        conversation_id=request.conversation_id,
        model_preference=request.model_preference,
    )
    await record_audit_event(
        user_id,
        "assistant.question.answered",
        "assistant_message",
        response.get("id"),
        changes={
            "transaction_id": request.transaction_id,
            "citation_count": len(response.get("citations") or []),
            "insufficient_or_provider_error": bool(response.get("error")),
            "model_used": response.get("model_used"),
            "latency_ms": response.get("latency_ms"),
        },
    )
    return ChatMessageResponse(**response)

@router.get("/conversations")
async def list_conversations(current_user: dict = Depends(get_current_user)):
    db = get_database()
    user_id = str(current_user["_id"])
    messages = await db.chat_history.find({"user_id": user_id}).sort("timestamp", -1).to_list(5000)
    groups = {}
    for message in messages:
        conversation_id = message.get("conversation_id") or "legacy"
        group = groups.setdefault(conversation_id, {"conversation_id": conversation_id, "title": "New conversation", "updated_at": message.get("timestamp", ""), "message_count": 0})
        group["message_count"] += 1
        if message.get("role") == "user":
            group["title"] = message.get("content", "New conversation")[:80]
    return sorted(groups.values(), key=lambda group: group["updated_at"], reverse=True)

@router.get("/history", response_model=List[ChatMessageResponse])
async def get_history(conversation_id: str | None = None, current_user: dict = Depends(get_current_user)):
    db = get_database()
    user_id = str(current_user["_id"])
    query = {"user_id": user_id}
    if conversation_id and conversation_id != "legacy":
        query["conversation_id"] = conversation_id
    elif conversation_id == "legacy":
        query["$or"] = [{"conversation_id": "legacy"}, {"conversation_id": {"$exists": False}}]
    cursor = db.chat_history.find(query).sort("timestamp", 1)
    history = await cursor.to_list(200)

    formatted = []
    for idx, item in enumerate(history):
        formatted.append(
            ChatMessageResponse(
                id=str(item.get("_id", f"hist-{idx}")),
                role=item.get("role", "user"),
                content=item.get("content", ""),
                timestamp=item.get("timestamp", ""),
                citations=item.get("citations"),
                supporting_evidence=serialize_database_value(item.get("supporting_evidence")),
                error=item.get("error", False),
                conversation_id=item.get("conversation_id"),
                intent=item.get("intent"),
            )
        )
    return formatted

@router.post("/clear")
async def clear_history(request: ClearConversationRequest | None = None, current_user: dict = Depends(get_current_analyst)):
    db = get_database()
    user_id = str(current_user["_id"])
    query = {"user_id": user_id}
    if request and request.conversation_id and request.conversation_id != "legacy":
        query["conversation_id"] = request.conversation_id
    elif request and request.conversation_id == "legacy":
        query["$or"] = [{"conversation_id": "legacy"}, {"conversation_id": {"$exists": False}}]
    result = await db.chat_history.delete_many(query)
    await record_audit_event(
        user_id,
        "assistant.history.cleared",
        "assistant_history",
        changes={"messages_deleted": result.deleted_count, "conversation_id": request.conversation_id if request else None},
    )
    return {"success": True, "message": "Conversation history cleared."}
