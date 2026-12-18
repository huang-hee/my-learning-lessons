# region route-imports
import time

from fastapi import APIRouter, HTTPException

from web.deps import Owner, Sessions
from web.models import TitleBody

router = APIRouter(prefix="/api")
# endregion route-imports


@router.post("/sessions", status_code=201)
async def create_session(body: TitleBody, owner: Owner, sessions: Sessions) -> dict[str, object]:
    raise HTTPException(501, "请实现会话创建")


def blocking_status() -> dict[str, bool]:
    # 模拟只有同步接口的外部设备。
    time.sleep(0.2)
    return {"ok": True}


# region probe
@router.get("/probe")
async def probe() -> dict[str, bool]:
    return blocking_status()


# endregion probe
