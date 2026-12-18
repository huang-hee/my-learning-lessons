import logging
import re
from collections.abc import Mapping
from typing import Protocol
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from session_data import decode_cursor

logger = logging.getLogger(__name__)


class SessionListing(Protocol):
    async def list(self, owner_id: str, *, limit: int, before: str | None = None) -> object: ...


def create_app(service: SessionListing, api_keys: Mapping[str, str]) -> FastAPI:
    app = FastAPI()

    @app.get("/api/sessions")
    async def list_sessions(request: Request) -> JSONResponse:
        incoming_ids = request.headers.getlist("x-request-id")
        request_id = (
            incoming_ids[0]
            if len(incoming_ids) == 1 and re.fullmatch(r"[A-Za-z0-9._-]{1,128}", incoming_ids[0])
            else str(uuid4())
        )
        headers = {"x-request-id": request_id}
        auth = request.headers.getlist("authorization")
        match = (
            re.fullmatch(r"Bearer +([^\s,]+)", auth[0], flags=re.IGNORECASE)
            if len(auth) == 1
            else None
        )
        owner_id = api_keys.get(match.group(1)) if match else None
        if owner_id is None:
            headers["WWW-Authenticate"] = "Bearer"
            return JSONResponse(
                {"error": {"code": "unauthorized", "message": "缺少或错误的密钥"}},
                status_code=401,
                headers=headers,
            )

        raw_limit = request.query_params.get("limit", "20")
        before = request.query_params.get("before")
        fields = []
        if not re.fullmatch(r"[0-9]{1,3}", raw_limit) or not 1 <= int(raw_limit) <= 100:
            fields.append("limit")
        if before is not None and decode_cursor(before) is None:
            fields.append("before")
        if fields:
            return JSONResponse(
                {
                    "error": {
                        "code": "invalid_request",
                        "message": "请求不合法",
                        "details": {"fields": fields},
                    }
                },
                status_code=400,
                headers=headers,
            )
        try:
            page = await service.list(owner_id, limit=int(raw_limit), before=before)
            return JSONResponse(page, headers=headers)
        except Exception:
            logger.exception("处理请求失败，request_id=%s", request_id)
            return JSONResponse(
                {"error": {"code": "internal_error", "message": "服务内部错误"}},
                status_code=500,
                headers=headers,
            )

    return app
