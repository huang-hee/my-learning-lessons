import asyncio
import os
import sqlite3
from collections.abc import Coroutine, Iterator
from contextlib import closing, contextmanager
from pathlib import Path
from tempfile import TemporaryFile
from traceback import walk_tb
from typing import Any
from unittest.mock import patch

import pytest
from anyio import BrokenResourceError
from lesson_kit import (
    assert_equal,
    assert_raises,
    await_within,
    call_within,
    explain,
    import_target,
)
from lesson_kit import target_dir as get_target_dir
from mcp import ClientSession, McpError
from mcp.types import CallToolResult, TextContent

from examples.client import connect


@pytest.fixture
def db_path(tmp_path: Path) -> Path:
    path = tmp_path / "报销 # & 练习.sqlite"
    with closing(sqlite3.connect(path)) as conn, conn:
        conn.execute(
            """CREATE TABLE reports (
                owner TEXT NOT NULL, report_id TEXT NOT NULL, status TEXT NOT NULL,
                total_cents INTEGER NOT NULL, internal_note TEXT NOT NULL,
                PRIMARY KEY (owner, report_id)
            )"""
        )
        conn.executemany(
            "INSERT INTO reports VALUES (?, ?, ?, ?, ?)",
            [
                ("ops", "TEST-42", "已通过", 7205, "内部备注"),
                ("ops", " TEST-42 ", "待支付", 321, "编号含首尾空格"),
                ("ops", "TEST'43", "待审核", 1900, "含普通引号"),
                ("finance", "TEST-42", "待支付", 600, "同号但不同归属"),
                ("finance", "TEST-44", "待审核", 2300, "其他归属的编号"),
                ("Ops", "TEST-45", "已通过", 444, "归属以大小写区分"),
            ],
        )
    return path


@contextmanager
def record_timeouts() -> Iterator[list[str]]:
    """记下等回应超过 examples/client.py 设的 3 秒的请求。

    要在超时错误刚抛出时记：会话随后关闭，服务迟到的回应会让 SDK 再抛出 BrokenResourceError，
    顶掉原来的错误，在会话外面只看得到后一个。
    """
    timed_out: list[str] = []

    class RecordingSession(ClientSession):
        async def send_request(self, request: Any, *args: Any, **kwargs: Any) -> Any:
            try:
                return await super().send_request(request, *args, **kwargs)
            except McpError as error:
                # 等回应超时的错误由 TimeoutError 转来。服务自己答复的错误不是，错误码是 408 也不算
                if isinstance(error.__context__, TimeoutError):
                    timed_out.append(request.root.method)
                raise

    with patch("examples.client.ClientSession", RecordingSession):
        yield timed_out


def output_after_close(error: BaseException) -> str | None:
    """会话关闭后服务写到标准输出的那一行，太长时截断；错误不是这样来的、取不到这一行，返回 None。

    服务关掉标准输入、请求写不进去时，SDK 抛出的也是 BrokenResourceError，所以要看是不是读标准输出的
    stdout_reader 抛出的：它只在会话关闭、没有人接收时才会抛出。
    """
    if not isinstance(error, BrokenResourceError):
        return None
    for frame, _ in walk_tb(error.__traceback__):
        if frame.f_code.co_name == "stdout_reader":
            line = frame.f_locals.get("line")
            if line is None:
                return None
            shown = repr(line)
            # pytest 会折叠太长的说明，学习者就看不到「期望」「实际」
            return shown if len(shown) <= 200 else f"{shown[:200]}…（后面省略）"
    return None


def run_check(check: Coroutine[Any, Any, None]) -> None:
    with record_timeouts() as timed_out:
        try:
            asyncio.run(await_within(check, seconds=7, note="等待本地 MCP 会话完成"))
        except ExceptionGroup as group:
            # 客户端和会话各有一个任务组，取出其中唯一的原始判题失败。
            error: BaseException = group
            while isinstance(error, BaseExceptionGroup) and len(error.exceptions) == 1:
                error = error.exceptions[0]
            if timed_out:
                raise AssertionError(
                    explain(
                        f"判题等了 3 秒没有收到 {timed_out[0]} 请求的回应，"
                        "检查服务启动和处理请求时有没有卡住的地方，"
                        "或者有没有往标准输出写 MCP 消息以外的内容",
                        expected="3 秒内收到回应",
                        actual="超过 3 秒没有收到回应",
                    )
                ) from None
            line = output_after_close(error)
            if line is not None:
                raise AssertionError(
                    explain(
                        "会话关闭后，服务还在往标准输出写内容。去掉多余的 print"
                        "（调试信息写到标准错误），后台任务要在返回结果前结束",
                        expected="会话关闭后标准输出没有新内容",
                        actual=f"又收到一行 {line}",
                    )
                ) from None
            raise error from None


def result_text(result: CallToolResult) -> str:
    message = " ".join(block.text for block in result.content if isinstance(block, TextContent))
    return message.removeprefix("Error executing tool get_report: ")


def assert_report(result: CallToolResult, report_id: str, status: str, total_cents: int) -> None:
    assert not result.isError, explain(
        f"查询编号 {report_id!r} 失败，检查是否把原样的编号和启动归属作为 SQL 参数传入",
        expected="工具返回当前归属下这张报销单的数据",
        actual=f"收到工具错误：{result_text(result) or '没有错误说明'}",
    )
    assert_equal(
        f"编号 {report_id!r} 的结构化结果只包含这张单的编号、状态和金额",
        expected={"report_id": report_id, "status": status, "total_cents": total_cents},
        actual=result.structuredContent,
    )


def test_discover(db_path: Path) -> None:
    """通过 MCP 只公布按编号查询的只读工具"""

    async def check() -> None:
        async with connect(get_target_dir(), db_path, "ops") as (session, initialized):
            assert_equal(
                "客户端和服务端协商出练习的协议版本",
                expected="2025-11-25",
                actual=initialized.protocolVersion,
            )
            tools = (await session.list_tools()).tools
            assert_equal(
                "只需要注册 get_report",
                expected=["get_report"],
                actual=[tool.name for tool in tools],
            )
            tool = tools[0]
            assert_equal(
                "让客户端知道工具的只读意图",
                expected=True,
                actual=tool.annotations and tool.annotations.readOnlyHint,
            )
            properties = tool.inputSchema.get("properties", {})
            assert_equal("工具输入只有报销单编号", expected=["report_id"], actual=list(properties))
            assert_equal(
                "编号字段必填", expected=["report_id"], actual=tool.inputSchema.get("required")
            )
            bounds = properties["report_id"]
            assert_equal(
                "工具声明编号是长度 1 到 64 的字符串",
                expected=("string", 1, 64),
                actual=(bounds.get("type"), bounds.get("minLength"), bounds.get("maxLength")),
            )

    run_check(check())


def test_invalid_arguments(db_path: Path) -> None:
    """用工具错误拒绝缺失、类型错误和长度不合规的编号"""

    async def check() -> None:
        async with connect(get_target_dir(), db_path, "ops") as (session, _):
            tools = (await session.list_tools()).tools
            assert "get_report" in [tool.name for tool in tools], explain(
                "还不能调用查询工具",
                expected="get_report 已注册",
                actual=[tool.name for tool in tools],
            )
            for arguments in ({}, {"report_id": 42}, {"report_id": ""}, {"report_id": "a" * 65}):
                result = await session.call_tool("get_report", arguments)
                assert_equal("编号不合规时返回 isError", expected=True, actual=result.isError)
                message = result_text(result)
                assert "report_id" in message, explain(
                    "参数错误需要有不同于合法调用的说明",
                    expected="说明 report_id 为长度 1 到 64 的字符串",
                    actual=message,
                )

    run_check(check())


def test_projection(db_path: Path) -> None:
    """查到报销单时只返回编号、状态和金额"""

    async def check() -> None:
        async with connect(get_target_dir(), db_path, "ops") as (session, _):
            result = await session.call_tool("get_report", {"report_id": "TEST-42"})
            assert_report(result, "TEST-42", "已通过", 7205)
            assert "内部备注" not in result_text(result), explain(
                "文本结果也只给使用者可见字段",
                expected="没有内部备注",
                actual=result_text(result),
            )

    run_check(check())


def test_literal(db_path: Path) -> None:
    """带引号或首尾空格的编号也能按原样查到"""

    async def check() -> None:
        async with connect(get_target_dir(), db_path, "ops") as (session, _):
            result = await session.call_tool("get_report", {"report_id": "TEST'43"})
            assert_report(result, "TEST'43", "待审核", 1900)
            padded = await session.call_tool("get_report", {"report_id": " TEST-42 "})
            assert_report(padded, " TEST-42 ", "待支付", 321)

    run_check(check())


def test_owner_scope(db_path: Path) -> None:
    """按启动时的归属查询，其他归属与不存在给同样答复"""

    async def check() -> None:
        async with connect(get_target_dir(), db_path, "ops") as (session, _):
            missing = await session.call_tool("get_report", {"report_id": "TEST-00"})
            other = await session.call_tool("get_report", {"report_id": "TEST-44"})
            assert_equal("当前归属找不到编号时返回工具错误", expected=True, actual=missing.isError)
            assert_equal(
                "当前归属找不到编号时给统一说明",
                expected="未找到报销单",
                actual=result_text(missing),
            )
            assert_equal(
                "其他归属和不存在的报销单对客户端可见的结果应一致",
                expected=missing.model_dump(exclude_none=True),
                actual=other.model_dump(exclude_none=True),
            )
            override = await session.call_tool(
                "get_report", {"report_id": "TEST-44", "owner": "finance"}
            )
            assert_equal("多传 owner 也不能扩大查询权限", expected=True, actual=override.isError)
            assert_equal(
                "跨归属的错误结果没有报销单数据", expected=None, actual=override.structuredContent
            )
            case_variant = await session.call_tool("get_report", {"report_id": "TEST-45"})
            assert_equal(
                "绑定 ops 时不能查询仅存在于 Ops 归属的 TEST-45",
                expected=missing.model_dump(exclude_none=True),
                actual=case_variant.model_dump(exclude_none=True),
            )
        async with connect(get_target_dir(), db_path, "finance") as (session, _):
            result = await session.call_tool("get_report", {"report_id": "TEST-42"})
            assert_report(result, "TEST-42", "待支付", 600)
        async with connect(get_target_dir(), db_path, "Ops") as (session, _):
            result = await session.call_tool("get_report", {"report_id": "TEST-45"})
            assert_report(result, "TEST-45", "已通过", 444)

    run_check(check())


def test_read_only(db_path: Path) -> None:
    """可读数据库文件、不可修改该文件，缺库时不建新文件"""
    server = import_target("reports_server")

    def check_connection() -> None:
        with closing(server.open_reports_db(db_path)) as connection:
            row = connection.execute("SELECT COUNT(*) FROM reports").fetchone()
            assert_equal(
                "用只读连接读取同一个练习库",
                expected=6,
                actual=None if row is None else row[0],
            )
            assert_raises(
                sqlite3.OperationalError,
                lambda: connection.execute("CREATE TABLE extra (id INTEGER)"),
                note="用查询服务打开的连接尝试写入",
            )
        missing_file = db_path.with_name("missing.sqlite")
        assert_raises(
            sqlite3.OperationalError,
            lambda: server.open_reports_db(missing_file),
            note="打开不存在的数据库要失败，因为只读模式应禁止创建",
        )
        assert_equal(
            "只读连接失败不能留下空数据库文件", expected=False, actual=missing_file.exists()
        )

    call_within(check_connection, seconds=3)


def test_database_error(db_path: Path) -> None:
    """数据库故障只给客户端稳定提示，并在标准错误记录故障"""
    incomplete = db_path.with_name("空表结构.sqlite")
    with closing(sqlite3.connect(incomplete)) as conn:
        conn.execute("CREATE TABLE unrelated (id INTEGER)")

    async def check() -> None:
        for path in (incomplete, db_path.with_name("missing.sqlite")):
            with TemporaryFile(mode="w+", encoding="utf-8", errors="replace") as stderr:
                async with connect(get_target_dir(), path, "ops", errlog=stderr) as (session, _):
                    log_start = os.fstat(stderr.fileno()).st_size
                    result = await session.call_tool("get_report", {"report_id": "TEST-42"})
                    log_size = os.fstat(stderr.fileno()).st_size - log_start
                    assert_equal("数据库故障是工具错误", expected=True, actual=result.isError)
                    assert_equal(
                        "数据库故障只给客户端提示重试的消息",
                        expected="报销单暂时无法查询",
                        actual=result_text(result),
                    )
                    assert_equal(
                        "故障结果不含业务数据", expected=None, actual=result.structuredContent
                    )
                    assert_equal(
                        "数据库故障后服务仍能回答工具列表",
                        expected=["get_report"],
                        actual=[tool.name for tool in (await session.list_tools()).tools],
                    )
                stderr.seek(log_start)
                assert stderr.read(log_size).strip(), explain(
                    f"查询使用 {path.name!r} 时，服务端要把数据库故障写到 stderr",
                    expected="一条可以排查故障的日志",
                    actual="查询期间标准错误没有新增日志",
                )

    run_check(check())
