import argparse
import asyncio
import logging
import sqlite3
import sys
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Annotated, Literal

import jwt
from mcp.server import MCPServer
from mcp.server.auth.middleware.auth_context import get_access_token
from mcp.server.auth.provider import AccessToken
from mcp.server.auth.settings import AuthSettings
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import ToolAnnotations
from pydantic import AnyHttpUrl, BaseModel, StringConstraints
from starlette.applications import Starlette

log = logging.getLogger("reports")


class Report(BaseModel):
    report_id: str
    status: Literal["待审核", "待支付", "已通过"]
    total_cents: int


@dataclass(frozen=True)
class TokenRules:
    issuer: str
    resource: str
    public_key: str


def open_reports_db(db_path: Path) -> sqlite3.Connection:
    connection = sqlite3.connect(f"{db_path.absolute().as_uri()}?mode=ro", uri=True)
    connection.row_factory = sqlite3.Row
    return connection


def lookup_report(db_path: Path, owner: str, report_id: str) -> Report | None:
    connection = open_reports_db(db_path)
    try:
        rows = connection.execute(
            "SELECT report_id, status, total_cents FROM reports"
            " WHERE report_id = :report_id AND owner = :owner",
            {"owner": owner, "report_id": report_id},
        ).fetchall()
    finally:
        connection.close()
    return Report(**dict(rows[0])) if rows else None


def create_server(db_path: Path, owner_of: Callable[[], str], **options: object) -> MCPServer:
    server = MCPServer("reports", version="1.0.0", log_level="ERROR", **options)  # type: ignore[arg-type]

    async def get_report(
        report_id: Annotated[str, StringConstraints(strict=True, min_length=1, max_length=64)],
    ) -> Report:
        owner = owner_of()
        try:
            found = await asyncio.to_thread(lookup_report, db_path, owner, report_id)
        except sqlite3.DatabaseError as error:
            print(f"查询失败：{error!r}", file=sys.stderr, flush=True)
            raise ToolError("报销单暂时无法查询") from error
        if not found:
            raise ToolError("未找到报销单")
        return found

    server.add_tool(
        get_report,
        description="查自己的一张报销单：状态，以及用分表示的金额。",
        annotations=ToolAnnotations(title="查报销单", read_only_hint=True, open_world_hint=False),
    )
    return server


class Verifier:
    """分两步：先验签名，再逐项核对声明。"""

    def __init__(self, rules: TokenRules) -> None:
        self.rules = rules

    async def verify_token(self, token: str) -> AccessToken | None:
        try:
            claims = jwt.decode(
                token, self.rules.public_key, algorithms=["ES256"], options={"verify_aud": False}
            )
        except jwt.PyJWTError:
            return None
        user, audience = claims.get("sub"), claims.get("aud")
        audiences = audience if isinstance(audience, list) else [audience]
        if claims.get("iss") != self.rules.issuer or self.rules.resource not in audiences:
            return None
        if not isinstance(user, str) or not user or "exp" not in claims:
            return None
        return AccessToken(
            token=token,
            client_id=str(claims.get("client_id")),
            scopes=claims.get("scope", "").split(" "),
            expires_at=int(claims["exp"]),
            resource=self.rules.resource,
            subject=user,
        )


def signed_in_user() -> str:
    access = get_access_token()
    assert access is not None and access.subject is not None
    return access.subject


def create_http_app(db_path: Path, rules: TokenRules) -> Starlette:
    settings = AuthSettings(
        issuer_url=AnyHttpUrl(rules.issuer),
        resource_server_url=AnyHttpUrl(rules.resource),
        required_scopes=["reports:read"],
        validate_token_resource=False,
    )
    server = create_server(db_path, signed_in_user, auth=settings, token_verifier=Verifier(rules))
    return server.streamable_http_app(json_response=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", type=Path, required=True)
    parser.add_argument("--owner", required=True)
    options = parser.parse_args()
    create_server(options.db, lambda: str(options.owner)).run()
