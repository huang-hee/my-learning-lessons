# region route-imports
import time

from domain import ChatSession, to_iso
from fastapi import APIRouter

from web.deps import Owner, Sessions
from web.models import PageLimit, SessionBody, SessionPage, TitleBody

router = APIRouter(prefix="/api")
# endregion route-imports


# region session-data
def session_data(session: ChatSession) -> dict[str, str]:
    return {
        "id": session.id,
        "owner_id": session.owner_id,
        "title": session.title,
        "created_at": to_iso(session.created_at),
        "updated_at": to_iso(session.updated_at),
    }


@router.post("/sessions", response_model=SessionBody, status_code=201)
async def create_session(body: TitleBody, owner: Owner, sessions: Sessions) -> dict[str, object]:
    return {"session": session_data(await sessions.create(owner, body.title))}


# endregion session-data


# region other-routes
@router.get("/sessions", response_model=SessionPage)
async def list_sessions(
    owner: Owner, sessions: Sessions, limit: PageLimit = 20, before: str | None = None
) -> dict[str, object]:
    page, cursor = await sessions.list(owner, limit=limit, before=before)
    return {"sessions": [session_data(row) for row in page], "next_cursor": cursor}


@router.get("/sessions/{session_id}", response_model=SessionBody)
async def get_session(session_id: str, owner: Owner, sessions: Sessions) -> dict[str, object]:
    return {"session": session_data(await sessions.get(owner, session_id))}


@router.patch("/sessions/{session_id}", response_model=SessionBody)
async def rename_session(
    session_id: str, body: TitleBody, owner: Owner, sessions: Sessions
) -> dict[str, object]:
    return {"session": session_data(await sessions.rename(owner, session_id, body.title))}


# endregion other-routes


def blocking_status() -> dict[str, bool]:
    # 模拟只有同步接口的外部设备。
    time.sleep(0.2)
    return {"ok": True}


# region probe
@router.get("/probe")
async def probe() -> dict[str, bool]:
    return blocking_status()


# endregion probe
