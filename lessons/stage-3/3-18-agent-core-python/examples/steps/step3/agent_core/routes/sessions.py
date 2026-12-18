from fastapi import APIRouter
from starlette.responses import JSONResponse

from agent_core.store.messages import list_messages
from agent_core.store.sessions import find_session
from agent_core.web.deps import CoreDep, Owner
from agent_core.web.errors import not_found
from agent_core.web.serialize import message_json

router = APIRouter()


@router.get("/sessions/{session_id}/messages")
async def get_session_messages(session_id: str, core: CoreDep, owner: Owner) -> JSONResponse:
    session = find_session(core.db, session_id, owner)
    if session is None:
        raise not_found("会话")
    messages = [message_json(message) for message in list_messages(core.db, session.id)]
    return JSONResponse({"messages": messages})
