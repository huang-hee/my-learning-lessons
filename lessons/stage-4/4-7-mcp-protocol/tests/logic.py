import asyncio
import json
import os
import sys
from collections.abc import Sequence
from contextlib import suppress
from pathlib import Path

from lesson_kit import assert_equal, await_within, explain, run_python

type JsonObject = dict[str, object]
VERSION = "2025-11-25"


def ask(request_id: int | str, method: str, **params: object) -> JsonObject:
    return {"jsonrpc": "2.0", "id": request_id, "method": method, "params": params}


def initialize(requested: str = VERSION) -> JsonObject:
    return ask(
        1,
        "initialize",
        protocolVersion=requested,
        capabilities={},
        clientInfo={"name": "test-client", "version": "1.0.0"},
    )


def ready() -> JsonObject:
    return {"jsonrpc": "2.0", "method": "notifications/initialized"}


def mapping(raw: object, note: str) -> JsonObject:
    if not isinstance(raw, dict):
        raise AssertionError(explain(note, expected="一个 JSON 对象", actual=raw))
    return dict(raw)


def entries(result: JsonObject, field: str) -> list[JsonObject]:
    values = result.get(field)
    if not isinstance(values, list):
        raise AssertionError(
            explain(f"读取返回的 {field}", expected="一个 JSON 数组", actual=values)
        )
    return [mapping(value, f"读取 {field} 中的一项") for value in values]


def parse_reply(line: str) -> JsonObject:
    try:
        reply = mapping(json.loads(line), "验证 stdout 中传输的消息")
    except ValueError as error:
        raise AssertionError(
            explain("解析 stdout 中的一行", expected="完整的 JSON-RPC 消息", actual=line)
        ) from error
    assert_equal("验证 JSON-RPC 版本标记", expected="2.0", actual=reply.get("jsonrpc"))
    assert_equal(
        "响应包含 result 或 error 中的一种",
        expected=1,
        actual=int("result" in reply) + int("error" in reply),
    )
    return reply


async def ping_before_eof(target: Path) -> None:
    env = {**os.environ, "PYTHONUTF8": "1"}
    env.pop("PYTHONUNBUFFERED", None)
    process = await asyncio.create_subprocess_exec(
        sys.executable,
        "server.py",
        cwd=target,
        env=env,
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
    )
    assert process.stdin is not None and process.stdout is not None
    try:
        process.stdin.write((json.dumps(ask("live-ping", "ping")) + "\n").encode("utf-8"))
        await process.stdin.drain()
        line = await await_within(
            process.stdout.readline(),
            seconds=4,
            note="保持 stdin 打开时等待 ping 响应，检查每条应答是否换行并刷新 stdout",
        )
        assert line.endswith(b"\n"), explain(
            "在 stdin 仍打开时读取完整的 ping 响应",
            expected="一行以换行结尾的 JSON-RPC 响应",
            actual=line or "stdout 已关闭",
        )
        reply = parse_reply(line.decode("utf-8"))
        assert_equal("ping 响应对应请求 id", expected="live-ping", actual=reply.get("id"))
        assert_equal("ping 返回空对象", expected={}, actual=result(reply))

        process.stdin.close()
        remaining, _ = await await_within(
            process.communicate(), seconds=4, note="关闭 stdin 后等待服务端退出"
        )
        assert_equal("服务端退出码", expected=0, actual=process.returncode)
        assert_equal("一个 ping 只应答一次", expected="", actual=remaining.decode("utf-8"))
    finally:
        process.stdin.close()
        if process.returncode is None:
            with suppress(ProcessLookupError):
                process.kill()
            await process.communicate()


def exchange(target: Path, messages: Sequence[object]) -> list[JsonObject]:
    payload = "".join(
        (msg if isinstance(msg, str) else json.dumps(msg, ensure_ascii=False)) + "\n"
        for msg in messages
    )
    process = run_python(["server.py"], timeout=4, cwd=target, input=payload)
    assert_equal(
        "客户端关闭 stdin，等待服务端正常退出",
        expected=0,
        actual=process.returncode,
    )
    lines = process.stdout.rstrip("\n").split("\n") if process.stdout else []
    replies = [parse_reply(line) for line in lines]
    expected_ids = [msg["id"] for msg in messages if isinstance(msg, dict) and "id" in msg]
    assert_equal(
        "逐行对应响应与请求，通知不应产生响应",
        expected=expected_ids,
        actual=[reply.get("id") for reply in replies],
    )
    return replies


def result(reply: JsonObject) -> JsonObject:
    return mapping(
        reply.get("result"), f"读取请求 {reply.get('id')} 的 result，收到 {reply.get('error')}"
    )


def error_code(reply: JsonObject, note: str = "读取顶层 error") -> object:
    if not isinstance(error := reply.get("error"), dict):
        raise AssertionError(explain(note, expected="带顶层 error 的响应", actual=reply))
    return dict(error).get("code")
