import asyncio
import time
from typing import Annotated

from domain import to_iso
from fastapi import APIRouter, Query, Request, status
from pydantic import BaseModel, StrictStr
from session_service import SessionService

router = APIRouter()


class NewTitle(BaseModel, extra="forbid"):
    title: StrictStr


class Item(BaseModel):
    id: str
    title: str
    created_at: str
    updated_at: str


class One(BaseModel):
    session: Item


class Many(BaseModel):
    sessions: list[Item]
    next_cursor: str | None = None


def service(request: Request) -> SessionService:
    state = request.state
    return SessionService(state.repository, state.now, state.new_id)


def item(row) -> Item:
    return Item(
        id=row.id,
        title=row.title,
        created_at=to_iso(row.created_at),
        updated_at=to_iso(row.updated_at),
    )


@router.post("/sessions", status_code=status.HTTP_201_CREATED)
async def create(request: Request, new: NewTitle) -> One:
    return One(session=item(await service(request).create(request.state.owner, new.title)))


@router.get("/sessions")
async def index(
    request: Request, limit: Annotated[int, Query(gt=0, lt=101)] = 20, before: str | None = None
) -> Many:
    rows, cursor = await service(request).list(request.state.owner, limit=limit, before=before)
    return Many(sessions=[item(row) for row in rows], next_cursor=cursor)


@router.get("/sessions/{key}")
async def show(request: Request, key: str) -> One:
    return One(session=item(await service(request).get(request.state.owner, key)))


@router.patch("/sessions/{key}")
async def rename(request: Request, key: str, new: NewTitle) -> One:
    return One(session=item(await service(request).rename(request.state.owner, key, new.title)))


def blocking_status() -> dict[str, bool]:
    time.sleep(0.2)
    return {"ok": True}


@router.get("/probe")
async def probe() -> dict[str, bool]:
    return await asyncio.get_running_loop().run_in_executor(None, blocking_status)
