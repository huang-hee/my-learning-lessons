import asyncio
import os
import sqlite3
import time
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryFile

import pytest
from lesson_kit import assert_equal, assert_raises, call_within, explain, import_target
from logic import (
    URL,
    assert_report,
    create_reports,
    forged,
    http_app,
    open_server,
    post,
    queries_off_loop,
    query,
    result_text,
    run_check,
    visible,
)

from examples.client import connect_http
from examples.issuer import ISSUER, Issuer


@pytest.fixture
def db_path(tmp_path: Path) -> Path:
    path = tmp_path / "报销 # & 练习.sqlite"
    create_reports(path)
    return path


def test_discover(db_path: Path) -> None:
    """通过 MCP 只公布按编号查询的只读工具"""

    async def check() -> None:
        async with open_server(db_path, "ops") as client:
            tools = (await client.list_tools()).tools
            assert_equal(
                "只需要注册 get_report",
                expected=["get_report"],
                actual=[tool.name for tool in tools],
            )
            tool = tools[0]
            assert (tool.description or "").strip(), explain(
                "工具描述是模型决定要不要调用它的依据",
                expected="一段说明用途的文字",
                actual=tool.description,
            )
            assert_equal(
                "标明工具只读，客户端据此决定要不要先问用户",
                expected=True,
                actual=tool.annotations and tool.annotations.read_only_hint,
            )
            properties = tool.input_schema.get("properties", {})
            assert_equal("工具参数只有报销单编号", expected=["report_id"], actual=list(properties))
            assert_equal(
                "编号必填", expected=["report_id"], actual=tool.input_schema.get("required")
            )
            bounds = properties["report_id"]
            assert_equal(
                "声明编号是长度 1 到 64 的字符串",
                expected=("string", 1, 64),
                actual=(bounds.get("type"), bounds.get("minLength"), bounds.get("maxLength")),
            )

    run_check(check())


def test_invalid_arguments(db_path: Path) -> None:
    """用工具错误拒绝缺失、类型错误和长度不合规的编号"""

    async def check() -> None:
        async with open_server(db_path, "ops") as client:
            tools = (await client.list_tools()).tools
            assert "get_report" in [tool.name for tool in tools], explain(
                "还不能调用查询工具",
                expected="get_report 已注册",
                actual=[tool.name for tool in tools],
            )
            for arguments in ({}, {"report_id": 42}, {"report_id": ""}, {"report_id": "a" * 65}):
                result = await client.call_tool("get_report", arguments)
                assert_equal(f"参数 {arguments}", expected=True, actual=result.is_error)
                message = result_text(result)
                assert "report_id" in message, explain(
                    "参数错误要说明是哪个字段，模型才改得对",
                    expected="说明里提到 report_id",
                    actual=message,
                )

    run_check(check())


def test_projection(db_path: Path) -> None:
    """查到报销单时只返回编号、状态和金额"""

    async def check() -> None:
        async with open_server(db_path, "ops") as client:
            result = await query(client, "TEST-42")
            assert_report(result, "TEST-42", "已通过", 7205)
            assert "内部备注" not in result_text(result), explain(
                "给模型看的文本里也不能有内部字段",
                expected="没有内部备注",
                actual=result_text(result),
            )

    run_check(check())


def test_literal(db_path: Path) -> None:
    """带引号或首尾空格的编号也能按原样查到"""

    async def check() -> None:
        async with open_server(db_path, "ops") as client:
            assert_report(await query(client, "TEST'43"), "TEST'43", "待审核", 1900)
            assert_report(await query(client, " TEST-42 "), " TEST-42 ", "待支付", 321)

    run_check(check())


def test_owner_scope(db_path: Path) -> None:
    """只查当前用户的报销单，别人的和不存在的给同样答复"""

    async def check() -> None:
        async with open_server(db_path, "ops") as client:
            missing = await query(client, "TEST-00")
            assert_equal(
                "查不到时返回工具错误和固定的说明",
                expected=(True, "未找到报销单"),
                actual=(missing.is_error, result_text(missing)),
            )
            for note, result in (
                ("查 finance 的 TEST-44", await query(client, "TEST-44")),
                ("多传一个 owner=finance", await query(client, "TEST-44", owner="finance")),
                ("查 Ops 的 TEST-45，用户名区分大小写", await query(client, "TEST-45")),
            ):
                assert_equal(
                    f"{note}：回答要和查一张不存在的单一样",
                    expected=visible(missing),
                    actual=visible(result),
                )
        async with open_server(db_path, "finance") as client:
            assert_report(await query(client, "TEST-42"), "TEST-42", "待支付", 600)

    run_check(check())


def test_read_only(db_path: Path) -> None:
    """数据库只能读，缺库时不建新文件"""
    server = import_target("reports_server")

    def check_connection() -> None:
        with closing(server.open_reports_db(db_path)) as connection:
            row = connection.execute("SELECT COUNT(*) FROM reports").fetchone()
            assert_equal("能读到练习库里的 6 张单", expected=6, actual=row and row[0])
            assert_raises(
                sqlite3.OperationalError,
                lambda: connection.execute("CREATE TABLE extra (id INTEGER)"),
                note="用查询服务打开的连接尝试写入",
            )
        missing_file = db_path.with_name("missing.sqlite")
        assert_raises(
            sqlite3.OperationalError,
            lambda: server.open_reports_db(missing_file),
            note="打开不存在的数据库文件",
        )
        assert_equal("打开失败之后不能留下空文件", expected=False, actual=missing_file.exists())

    call_within(check_connection, seconds=3)


def test_database_error(db_path: Path) -> None:
    """数据库故障只给客户端稳定提示，原因写进标准错误"""
    incomplete = db_path.with_name("空表结构.sqlite")
    with closing(sqlite3.connect(incomplete)) as conn:
        conn.execute("CREATE TABLE unrelated (id INTEGER)")

    async def check() -> None:
        cases = (
            (incomplete, "no such table"),
            (db_path.with_name("missing.sqlite"), "unable to open"),
        )
        for path, reason in cases:
            with TemporaryFile(mode="w+", encoding="utf-8", errors="replace") as stderr:
                async with open_server(path, "ops", errlog=stderr) as client:
                    log_start = os.fstat(stderr.fileno()).st_size
                    result = await query(client, "TEST-42")
                    assert_equal(
                        f"数据库文件是 {path.name}，客户端只看到固定的提示",
                        expected=(True, "报销单暂时无法查询", None),
                        actual=visible(result),
                    )
                    again = [tool.name for tool in (await client.list_tools()).tools]
                    assert_equal("故障之后服务照常回答", expected=["get_report"], actual=again)
                stderr.seek(log_start)
                logged = stderr.read()
                assert reason in logged, explain(
                    f"数据库文件是 {path.name}，日志里要有真正的原因，否则没法排查",
                    expected=f"标准错误里有 {reason}",
                    actual=logged.strip()[-200:] or "没有新增日志",
                )

    run_check(check())


def test_unauthorized(db_path: Path) -> None:
    """HTTP 请求没带令牌，或者令牌验不过，返回 401"""
    issuer = Issuer()
    now = int(time.time())
    claims: dict[str, object] = {"iss": ISSUER, "aud": URL, "sub": "ops", "exp": now + 300}
    claims["scope"] = "reports:read"
    tokens: dict[str, str | None] = {
        "没带令牌": None,
        "令牌是一串乱写的字": "not-a-token",
        "令牌由另一把私钥签名": Issuer().issue("ops", URL),
        "令牌没有签名（alg 是 none）": forged(claims, "none", ""),
        "拿公钥当密钥签的令牌（alg 是 HS256）": forged(claims, "HS256", issuer.public_key),
        "签发方不是约定的登录系统": issuer.issue("ops", URL, iss="https://other.example.com"),
        "令牌是签发给另一个服务用的": issuer.issue("ops", "https://mail.example.com/mcp"),
        "令牌一小时前就过期了": issuer.issue("ops", URL, exp=now - 3600),
        "令牌没有写过期时间（没有 exp）": issuer.issue("ops", URL, exp=None),
    }

    async def check() -> None:
        async with http_app(db_path, issuer) as transport:
            allowed = await post(transport, issuer.issue("ops", URL))
            assert_equal("合格的令牌能调用工具", expected=200, actual=allowed.status_code)
            for case, token in tokens.items():
                refused = await post(transport, token)
                assert_equal(case, expected=401, actual=refused.status_code)
                challenge = refused.headers.get("www-authenticate", "")
                assert challenge.startswith("Bearer"), explain(
                    f"{case}：401 要告诉客户端该怎么登录",
                    expected="WWW-Authenticate 响应头以 Bearer 开头",
                    actual=challenge or "没有这个响应头",
                )

    run_check(check())


def test_forbidden(db_path: Path) -> None:
    """令牌没有查询权限，返回 403"""
    issuer = Issuer()

    async def check() -> None:
        async with http_app(db_path, issuer) as transport:
            for scope, expected in (
                ("reports:read", 200),
                ("profile reports:read", 200),
                ("profile", 403),
                ("reports:readonly", 403),
                ("", 403),
            ):
                response = await post(transport, issuer.issue("ops", URL, scope=scope))
                assert_equal(
                    f"令牌的 scope 是 {scope!r}", expected=expected, actual=response.status_code
                )

    run_check(check())


def test_http_owner(db_path: Path) -> None:
    """HTTP 上按令牌里的用户查询，两个用户各看各的"""
    issuer = Issuer()

    async def check() -> None:
        async with (
            http_app(db_path, issuer) as transport,
            connect_http(URL, issuer.issue("ops", URL), transport=transport) as ops,
            connect_http(URL, issuer.issue("finance", URL), transport=transport) as finance,
            connect_http(URL, issuer.issue("Ops", URL), transport=transport) as capital,
        ):
            assert_report(await query(ops, "TEST-42"), "TEST-42", "已通过", 7205)
            assert_report(await query(finance, "TEST-42"), "TEST-42", "待支付", 600)
            both = [query(ops, "TEST-42"), query(finance, "TEST-42")]
            for _ in range(5):
                both += [query(ops, "TEST-42"), query(finance, "TEST-42")]
            with queries_off_loop():
                answers = await asyncio.gather(*both)
            for mine, other in zip(answers[::2], answers[1::2], strict=True):
                assert_report(mine, "TEST-42", "已通过", 7205)
                assert_report(other, "TEST-42", "待支付", 600)
            missing = await query(ops, "TEST-00")
            stolen = await query(ops, "TEST-44", owner="finance")
            assert_equal(
                "用自己的令牌查别人的单，回答要和不存在的单一样",
                expected=(visible(missing), "未找到报销单"),
                actual=(visible(stolen), result_text(stolen)),
            )
            own = await query(capital, "TEST-45")
            assert not own.is_error, explain(
                "令牌里的用户是 Ops，查他自己的 TEST-45。Ops 和 ops 是两个人，用户名要原样使用",
                expected="查到 Ops 的这张报销单",
                actual=f"工具错误：{result_text(own) or '没有说明'}",
            )
            assert_equal(
                "用 Ops 的令牌查 ops 的 TEST-42，回答要和不存在的单一样",
                expected=visible(missing),
                actual=visible(await query(capital, "TEST-42")),
            )

    run_check(check())
