import asyncio
import base64
import hashlib
import hmac
import json
import sqlite3
import sys
import threading
from collections.abc import AsyncIterator, Coroutine, Iterator
from contextlib import asynccontextmanager, closing, contextmanager
from pathlib import Path
from tempfile import TemporaryFile
from typing import Any, TextIO

import httpx2
from lesson_kit import assert_equal, await_within, explain, import_target
from lesson_kit import target_dir as get_target_dir
from mcp import Client
from mcp.shared.exceptions import ConnectionClosedError, RequestTimeoutError
from mcp.types import CallToolResult, TextContent

from examples.client import connect
from examples.issuer import ISSUER, Issuer

URL = "http://127.0.0.1:8848/mcp"


def create_reports(path: Path) -> None:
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
                ("finance", "TEST-42", "待支付", 600, "同号，另一个用户"),
                ("finance", "TEST-44", "待审核", 2300, "只有另一个用户有"),
                ("Ops", "TEST-45", "已通过", 444, "用户名区分大小写"),
            ],
        )


def run_check(check: Coroutine[Any, Any, None]) -> None:
    try:
        asyncio.run(await_within(check, seconds=8, note="等服务启动、回答并退出"))
    except BaseExceptionGroup as group:
        # 客户端在任务组里运行，把里面唯一的那个原因取出来
        error: BaseException = group
        while isinstance(error, BaseExceptionGroup) and len(error.exceptions) == 1:
            error = error.exceptions[0]
        raise error from None


@asynccontextmanager
async def open_server(
    db_path: Path, owner: str, errlog: TextIO | None = None
) -> AsyncIterator[Client]:
    """启动学习者的服务并连上。服务没起来或卡住时，说明里带上标准错误的最后一行。"""
    with TemporaryFile(mode="w+", encoding="utf-8", errors="replace") as captured:
        log = errlog or captured
        try:
            async with connect(get_target_dir(), db_path, owner, errlog=log) as client:
                yield client
        except (ConnectionClosedError, RequestTimeoutError, BaseExceptionGroup) as error:
            cause: BaseException = error
            while isinstance(cause, BaseExceptionGroup) and len(cause.exceptions) == 1:
                cause = cause.exceptions[0]
            log.seek(0)
            lines = log.read().strip().splitlines() or ["（空）"]
            if errlog is None:
                print(*lines, sep="\n", file=sys.stderr)
            if isinstance(cause, ConnectionClosedError):
                raise AssertionError(
                    explain(
                        "服务在回答之前就退出了",
                        expected="服务一直运行到客户端关闭连接",
                        actual=f"标准错误的最后一行：{lines[-1]}",
                    )
                ) from None
            if isinstance(cause, RequestTimeoutError):
                raise AssertionError(
                    explain(
                        "服务一直没有回答，检查启动时和工具里有没有卡住的地方",
                        expected="5 秒内收到应答",
                        actual=str(cause),
                    )
                ) from None
            raise


def result_text(result: CallToolResult) -> str:
    message = " ".join(block.text for block in result.content if isinstance(block, TextContent))
    return message.removeprefix("Error executing tool get_report: ")


async def query(client: Client, report_id: str, **extra: str) -> CallToolResult:
    return await client.call_tool("get_report", {"report_id": report_id, **extra})


def assert_report(result: CallToolResult, report_id: str, status: str, total_cents: int) -> None:
    assert not result.is_error, explain(
        f"查询编号 {report_id!r}，应当查到",
        expected="当前用户的这张报销单",
        actual=f"工具错误：{result_text(result) or '没有说明'}",
    )
    assert_equal(
        f"编号 {report_id!r} 的结构化结果只有编号、状态和金额",
        expected={"report_id": report_id, "status": status, "total_cents": total_cents},
        actual=result.structured_content,
    )


def visible(result: CallToolResult) -> tuple[bool, str, object]:
    """客户端能看到的部分，用来比较两次回答有没有差别。"""
    return bool(result.is_error), result_text(result), result.structured_content


# 线程号 → 观察期间在这个线程里打开了几次数据库
watched: dict[int, int] = {}


def count_connects(event: str, _args: tuple[object, ...]) -> None:
    if event == "sqlite3.connect" and threading.get_ident() in watched:
        watched[threading.get_ident()] += 1


# 审计事件由解释器发出，不管用哪种写法打开数据库都看得到；钩子装上就拆不掉，没有观察时什么都不做
sys.addaudithook(count_connects)


@contextmanager
def queries_off_loop() -> Iterator[None]:
    """块里的查询不能在事件循环的线程里做：查询没回来之前，这个线程处理不了别的请求。

    只看在哪个线程里打开数据库，不看用了多少时间，机器忙的时候结论也一样。
    """
    loop_thread = threading.get_ident()
    watched[loop_thread] = 0
    try:
        yield
        assert watched[loop_thread] == 0, explain(
            "查数据库会占住整个事件循环，一个慢查询就让所有人都等着",
            expected="没有 await 就写普通的 def，SDK 会放到线程里执行；"
            "写 async def 的话，打开连接和查询都要放进线程",
            actual="get_report 在事件循环的线程里打开了数据库",
        )
    finally:
        del watched[loop_thread]


# HTTP 部分在同一个进程里直接调用应用，不占端口


@asynccontextmanager
async def http_app(db_path: Path, issuer: Issuer) -> AsyncIterator[httpx2.ASGITransport]:
    module = import_target("reports_server")
    rules = module.TokenRules(issuer=ISSUER, resource=URL, public_key=issuer.public_key)
    app = module.create_http_app(db_path, rules)
    assert callable(app), explain(
        "create_http_app 要返回能接收 HTTP 请求的应用",
        expected="server.streamable_http_app(...) 的返回值",
        actual=app,
    )
    async with app.router.lifespan_context(app):
        yield httpx2.ASGITransport(app=app)


async def post(transport: httpx2.ASGITransport, token: str | None) -> httpx2.Response:
    """不经过 MCP 客户端，直接发一条 tools/call，看 HTTP 状态码。"""
    headers = {
        "Accept": "application/json, text/event-stream",
        "MCP-Protocol-Version": "2026-07-28",
        "Mcp-Method": "tools/call",
        "Mcp-Name": "get_report",
    }
    if token is not None:
        headers["Authorization"] = f"Bearer {token}"
    meta = {
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientCapabilities": {},
    }
    params = {"name": "get_report", "arguments": {"report_id": "TEST-42"}, "_meta": meta}
    message = {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": params}
    async with httpx2.AsyncClient(transport=transport, trust_env=False) as http:
        return await http.post(URL, headers=headers, json=message)


def forged(claims: dict[str, object], algorithm: str, secret: str) -> str:
    """不用私钥拼出来的令牌：不签名，或者把公开的公钥当成密钥来签。"""

    def part(data: bytes) -> str:
        return base64.urlsafe_b64encode(data).rstrip(b"=").decode()

    header = part(json.dumps({"alg": algorithm, "typ": "JWT"}).encode())
    body = f"{header}.{part(json.dumps(claims).encode())}"
    signature = hmac.new(secret.encode(), body.encode(), hashlib.sha256).digest()
    return f"{body}.{part(signature) if algorithm != 'none' else ''}"
