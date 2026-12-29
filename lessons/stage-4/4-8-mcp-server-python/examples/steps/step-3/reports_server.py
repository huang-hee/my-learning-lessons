import argparse
import logging
import sqlite3
from collections.abc import Callable
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path
from typing import Annotated, TypedDict

from mcp.server import MCPServer
from mcp.server.auth.provider import TokenVerifier
from mcp.server.auth.settings import AuthSettings
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import ToolAnnotations
from pydantic import Field
from starlette.applications import Starlette

logger = logging.getLogger(__name__)


# region report
class Report(TypedDict):
    report_id: str
    status: str
    total_cents: int


ReportId = Annotated[str, Field(strict=True, min_length=1, max_length=64)]
# endregion report


# region rules
@dataclass(frozen=True)
class TokenRules:
    """服务只认这样的令牌：谁签发的、签发给谁用、用哪把公钥验签。"""

    issuer: str
    resource: str
    public_key: str


# endregion rules


# region database
def open_reports_db(db_path: Path) -> sqlite3.Connection:
    uri = db_path.resolve().as_uri() + "?mode=ro"
    return sqlite3.connect(uri, uri=True, timeout=1.0)


def lookup_report(db_path: Path, owner: str, report_id: str) -> Report | None:
    with closing(open_reports_db(db_path)) as conn:
        row = conn.execute(
            """SELECT report_id, status, total_cents
               FROM reports
               WHERE owner = ? AND report_id = ?""",
            (owner, report_id),
        ).fetchone()
    if row is None:
        return None
    return {"report_id": row[0], "status": row[1], "total_cents": row[2]}


# endregion database


# region tool
def create_server(
    db_path: Path,
    owner_of: Callable[[], str],
    *,
    auth: AuthSettings | None = None,
    token_verifier: TokenVerifier | None = None,
) -> MCPServer:
    server = MCPServer("报销单查询", log_level="WARNING", auth=auth, token_verifier=token_verifier)

    @server.tool(annotations=ToolAnnotations(read_only_hint=True))
    def get_report(report_id: ReportId) -> Report:
        """按编号查询当前用户自己的一张报销单，返回审批状态和金额（单位：分）。"""
        try:
            report = lookup_report(db_path, owner_of(), report_id)
        except sqlite3.Error as error:
            logger.warning("报销单数据库查询失败", exc_info=error)
            raise ToolError("报销单暂时无法查询") from None
        if report is None:
            raise ToolError("未找到报销单")
        return report

    return server


# endregion tool


# region http
def create_http_app(db_path: Path, rules: TokenRules) -> Starlette:
    raise NotImplementedError("第 4 步再写：把服务放到 HTTP 上")


# endregion http


# region main
def main() -> None:
    parser = argparse.ArgumentParser(description="只读报销单 MCP 服务")
    parser.add_argument("--db", type=Path, required=True)
    parser.add_argument("--owner", required=True)
    args = parser.parse_args()
    create_server(args.db, lambda: str(args.owner)).run(transport="stdio")


if __name__ == "__main__":
    main()
# endregion main
