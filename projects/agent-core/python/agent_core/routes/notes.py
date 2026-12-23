import re

from fastapi import APIRouter, Request
from starlette.responses import JSONResponse

from agent_core.store.notes import find_note, list_notes
from agent_core.web.deps import CoreDep, Owner
from agent_core.web.errors import ApiError, invalid_request, not_found
from agent_core.web.serialize import note_json

router = APIRouter()

DEFAULT_LIMIT = 50
MAX_LIMIT = 100


@router.get("/notes")
async def get_notes(request: Request, core: CoreDep, owner: Owner) -> JSONResponse:
    limit = read_limit(request.query_params.get("limit"))
    after = request.query_params.get("after")
    # 游标不存在时报错，不当成从头开始：否则客户端会把读过的笔记再读一遍，自己却不知道
    if after is not None and find_note(core.db, after, owner) is None:
        raise ApiError(400, "invalid_cursor", "after 指定的笔记不存在")

    # 多取一条，用来判断后面还有没有
    notes = list_notes(core.db, owner, after=after, limit=limit + 1)
    page = notes[:limit]
    next_after = page[-1].id if len(notes) > limit else None
    return JSONResponse({"notes": [note_json(note) for note in page], "next_after": next_after})


@router.get("/notes/{note_id}")
async def get_note(note_id: str, core: CoreDep, owner: Owner) -> JSONResponse:
    note = find_note(core.db, note_id, owner)
    if note is None:
        raise not_found("笔记")
    return JSONResponse({"note": note_json(note)})


def read_limit(raw: str | None) -> int:
    """自己读而不声明成 int 参数：Pydantic 会接受 "+5"、" 5 " 这类写法，规格只允许数字。"""
    if raw is None:
        return DEFAULT_LIMIT
    limit = int(raw) if re.fullmatch(r"[0-9]{1,9}", raw) else 0
    if not 1 <= limit <= MAX_LIMIT:
        raise invalid_request(["limit"], f"limit 必须是 1～{MAX_LIMIT} 的整数")
    return limit
