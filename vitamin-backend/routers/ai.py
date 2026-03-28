from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from typing import List, Dict, Any
import models
from routers.auth import get_current_user
from services.agent import run_agent
import logging
from datetime import datetime, timezone

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/ai", tags=["AI"])


class ChatRequest(BaseModel):
    message: str


class ChatResponse(BaseModel):
    reply: str
    actions: List[str] = []


@router.post("/chat", response_model=ChatResponse)
async def chat(req: ChatRequest, current_user: models.User = Depends(get_current_user)):
    """
    Send a message to Coco (the AI Study Buddy).
    Coco has access to the user's full academic context and can create/modify tasks and goals.
    """
    logger.info(f"AI chat from {current_user.registration_number}: {req.message[:80]}")

    # Load last 20 messages as conversation history
    history_docs = await models.ChatMessage.find(
        {"owner_id": current_user.registration_number}
    ).sort("timestamp").to_list()
    history_docs = history_docs[-20:]  # keep last 20

    history = [{"role": m.role, "content": m.content} for m in history_docs]

    try:
        result = await run_agent(current_user, req.message, history)
    except Exception as e:
        logger.error(f"Agent error: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"AI agent error: {str(e)}")

    now = datetime.now(timezone.utc).isoformat()

    # Persist user message
    await models.ChatMessage(
        owner_id=current_user.registration_number,
        role="user",
        content=req.message,
        timestamp=now,
    ).insert()

    # Persist assistant reply
    await models.ChatMessage(
        owner_id=current_user.registration_number,
        role="assistant",
        content=result["reply"],
        timestamp=now,
    ).insert()

    logger.info(f"Coco replied ({len(result['reply'])} chars), actions: {result['actions']}")
    return ChatResponse(reply=result["reply"], actions=result["actions"])


@router.get("/history")
async def get_history(current_user: models.User = Depends(get_current_user)):
    """Fetch the full conversation history for the chat UI."""
    msgs = await models.ChatMessage.find(
        {"owner_id": current_user.registration_number}
    ).sort("timestamp").to_list()
    return [{"role": m.role, "content": m.content, "timestamp": m.timestamp} for m in msgs]


@router.delete("/history")
async def clear_history(current_user: models.User = Depends(get_current_user)):
    """Clear all chat history for this user."""
    await models.ChatMessage.find({"owner_id": current_user.registration_number}).delete()
    return {"message": "Chat history cleared"}
