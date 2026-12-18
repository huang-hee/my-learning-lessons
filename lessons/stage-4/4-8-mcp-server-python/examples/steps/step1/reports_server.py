import argparse
import sqlite3
from pathlib import Path
from typing import Annotated, TypedDict

from mcp.server.fastmcp import FastMCP
from mcp.server.fastmcp.exceptions import ToolError
from mcp.types import ToolAnnotations
from pydantic import Field


# region report
class Report(TypedDict):
    report_id: str
    status: str
    total_cents: int


ReportId = Annotated[str, Field(strict=True, min_length=1, max_length=64)]
# endregion report


# region database
def open_reports_db(db_path: Path) -> sqlite3.Connection:
    raise NotImplementedError("请补上只读连接")


def lookup_report(db_path: Path, owner: str, report_id: str) -> Report | None:
    raise NotImplementedError("请补上按归属查报销单")


# endregion database


# region tool
def create_server(db_path: Path, owner: str) -> FastMCP:
    server = FastMCP("报销单查询", log_level="WARNING")

    @server.tool(annotations=ToolAnnotations(readOnlyHint=True))
    def get_report(report_id: ReportId) -> Report:
        """按编号查询当前报销单归属下的状态和金额。"""
        raise ToolError("报销单查询尚未接通")

    return server


# endregion tool


# region main
def main() -> None:
    parser = argparse.ArgumentParser(description="只读报销单 MCP 服务")
    parser.add_argument("--db", type=Path, required=True)
    parser.add_argument("--owner", required=True)
    args = parser.parse_args()
    create_server(args.db, args.owner).run(transport="stdio")


if __name__ == "__main__":
    main()
# endregion main
