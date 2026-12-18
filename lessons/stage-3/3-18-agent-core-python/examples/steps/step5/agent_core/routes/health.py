from fastapi import APIRouter
from starlette.responses import JSONResponse

router = APIRouter()


@router.get("/healthz")
async def get_health() -> JSONResponse:
    """能响应就说明服务已经可以接收请求：恢复在开始处理请求之前就做完了。"""
    return JSONResponse({"status": "ok"})
