import asyncio
import json
import os
import re
import sys
from collections.abc import Sequence
from contextlib import suppress
from pathlib import Path
from tempfile import TemporaryFile

from lesson_kit import assert_equal, await_within, explain, run_python, target_dir

type JsonObject = dict[str, object]
VERSION = "2026-07-28"
META_VERSION = "io.modelcontextprotocol/protocolVersion"
META_CAPABILITIES = "io.modelcontextprotocol/clientCapabilities"
META: JsonObject = {
    META_VERSION: VERSION,
    META_CAPABILITIES: {},
    "io.modelcontextprotocol/clientInfo": {"name": "test-client", "version": "1.0.0"},
}


def ask(request_id: int | str, method: str, meta: object = None, /, **params: object) -> JsonObject:
    """一条带 _meta 的请求。meta 给了就原样使用，用来构造不合格的请求。"""
    return {
        "jsonrpc": "2.0",
        "id": request_id,
        "method": method,
        "params": {**params, "_meta": META if meta is None else meta},
    }


def mapping(raw: object, note: str) -> JsonObject:
    if not isinstance(raw, dict):
        raise AssertionError(explain(note, expected="一个 JSON 对象", actual=raw))
    return dict(raw)


def entries(body: JsonObject, field: str) -> list[JsonObject]:
    values = body.get(field)
    if not isinstance(values, list):
        raise AssertionError(
            explain(f"读取返回的 {field}", expected="一个 JSON 数组", actual=values)
        )
    return [mapping(value, f"读取 {field} 中的一项") for value in values]


def only(body: JsonObject, field: str) -> JsonObject:
    values = entries(body, field)
    assert_equal(f"{field} 里恰好有一项", expected=1, actual=len(values))
    return values[0]


# 一段堆栈的开头：下一行就是第一层的位置。异常组的每一行前面多一道竖线
START = (
    r"^(?:  \+ Exception Group )?Traceback \(most recent call last\):\n"
    r'(?:  \| )?  File "'
)
TRACE = re.compile(START, re.M)
# transport.py 接住异常时打印的堆栈，第一层是它自己；练习代码自己打印的不是
CAUGHT = re.compile(START + r'[^"]*transport\.py", line \d+, in answer$', re.M)
FRAME = re.compile(r'^  File "([^"]+)", line (\d+)')
MEMBER = re.compile(r"^ +\| (?!Traceback )(\S.*)$", re.M)


def trace_error(trace: str) -> str:
    """一段堆栈里的错误，后面写上出错的位置：只认服务目录里的文件。"""
    lines = [line.removeprefix("  | ") for line in trace.splitlines()[1:]]
    place = ""
    for number, line in enumerate(lines):
        # 堆栈里缩进的是出错的位置，第一个不缩进的行才是错误；再往后是错误文字的下一行，或者别的日志
        if line.strip() and not line[0].isspace():
            member = MEMBER.search("\n".join(lines[number + 1 :])) if trace[0] == " " else None
            return line + (f"，其中有 {member[1]}" if member else "") + place
        frame = FRAME.match(line)
        if frame and Path(frame[1]).resolve().parent == target_dir():
            place = f"（{Path(frame[1]).name} 第 {frame[2]} 行）"
    return "（空）"


def last_error(stderr: str) -> str:
    """服务退出前的最后一段堆栈里的错误；没有堆栈就取最后一行，语法错误的位置在它前面。"""
    traces = list(TRACE.finditer(stderr))
    if traces:
        return trace_error(stderr[traces[-1].start() :])
    lines = stderr.strip().splitlines() or ["（空）"]
    places = [
        f"（{Path(name).name} 第 {number} 行）"
        for name, number in re.findall(r'File "([^"]+)", line (\d+)', stderr)
        if Path(name).resolve().parent == target_dir()
    ]
    return lines[-1] + (places[-1] if places else "")


def decode(line: bytes) -> str:
    try:
        return line.decode("utf-8")
    except UnicodeDecodeError:
        raise AssertionError(
            explain(
                "stdout 里有一行不是 UTF-8 编码，客户端读不出来",
                expected="每一行都是 UTF-8 编码的 JSON-RPC 消息",
                actual=line[:80],
            )
        ) from None


def parse_reply(line: str) -> JsonObject:
    try:
        reply = mapping(json.loads(line), "读取 stdout 里的一条消息")
    except ValueError as error:
        raise AssertionError(
            explain(
                "stdout 里有一行不是协议消息，客户端读到它就会报错。日志要写到 stderr",
                expected="每一行都是一条 JSON-RPC 消息",
                actual=line,
            )
        ) from error
    assert_equal("应答里的 jsonrpc 版本", expected="2.0", actual=reply.get("jsonrpc"))
    assert_equal(
        "应答里 result 和 error 恰好有一个",
        expected=1,
        actual=int("result" in reply) + int("error" in reply),
    )
    return reply


async def answer_before_eof(target: Path) -> None:
    """stdin 还开着时就要收到应答；关掉 stdin 之后进程自己退出。"""
    env = {**os.environ, "PYTHONUTF8": "1"}
    env.pop("PYTHONUNBUFFERED", None)
    # 标准错误写进文件：服务打印得再多也不会因为没人读而卡住
    log = TemporaryFile(mode="w+", encoding="utf-8", errors="replace")
    process = await asyncio.create_subprocess_exec(
        sys.executable,
        "server.py",
        cwd=target,
        env=env,
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=log,
    )
    assert process.stdin is not None and process.stdout is not None
    try:
        # 服务一启动就退出时写不进去，原因由下面读应答的一步说明
        with suppress(ConnectionError):
            process.stdin.write((json.dumps(ask("live", "no/such/method")) + "\n").encode("utf-8"))
            await process.stdin.drain()
        line = await await_within(
            process.stdout.readline(),
            seconds=8,
            note="stdin 还开着时等一条应答，检查每条应答有没有换行、有没有刷新 stdout",
        )
        if not line:
            await await_within(process.wait(), seconds=8, note="stdout 关闭之后等服务退出")
            log.seek(0)
            raise AssertionError(
                explain(
                    "stdin 还开着，服务没有应答就退出了",
                    expected="一直运行到 stdin 关闭",
                    actual=f"退出码 {process.returncode}，"
                    f"标准错误里的报错：{last_error(log.read())}",
                )
            )
        assert line.endswith(b"\n"), explain(
            "stdin 还开着时读一条完整的应答",
            expected="一行以换行结尾的 JSON-RPC 消息",
            actual=line,
        )
        assert_equal("应答带回请求的 id", expected="live", actual=parse_reply(decode(line))["id"])
        process.stdin.close()
        remaining, _ = await await_within(
            process.communicate(), seconds=8, note="关闭 stdin 之后等服务退出"
        )
        assert_equal("服务退出码", expected=0, actual=process.returncode)
        assert_equal("一条请求只有一条应答", expected="", actual=decode(remaining))
    finally:
        process.stdin.close()
        if process.returncode is None:
            with suppress(ProcessLookupError):
                process.kill()
            await process.communicate()
        log.close()


def exchange(target: Path, messages: Sequence[object]) -> list[JsonObject]:
    """启动一个新的服务进程，把消息一次写完，按顺序收回全部应答。"""
    payload = "".join((msg if isinstance(msg, str) else json.dumps(msg)) + "\n" for msg in messages)
    process = run_python(["server.py"], timeout=8, cwd=target, input=payload)
    assert process.returncode == 0, explain(
        "处理完全部消息之后，服务应当在 stdin 关闭时正常退出",
        expected="退出码 0",
        actual=f"退出码 {process.returncode}，标准错误里的报错：{last_error(process.stderr)}",
    )
    lines = process.stdout.rstrip("\n").split("\n") if process.stdout else []
    replies = [parse_reply(line) for line in lines]
    expected_ids = [msg["id"] for msg in messages if isinstance(msg, dict) and "id" in msg]
    assert_equal(
        "每条请求一条应答，按 id 对应；通知和坏行没有应答",
        expected=expected_ids,
        actual=[reply.get("id") for reply in replies],
    )
    # 每次「服务内部错误」都在标准错误里留了一段堆栈，按先后对上，说明里才看得到真正的原因
    crashed = [reply for reply in replies if internal_error(reply)]
    caught = list(CAUGHT.finditer(process.stderr))
    if len(crashed) == len(caught):
        for reply, start in zip(crashed, caught, strict=True):
            reply[CRASH] = trace_error(process.stderr[start.start() :])
    return replies


CRASH = "判题附上的错误"


def internal_error(reply: JsonObject) -> bool:
    error = reply.get("error")
    return isinstance(error, dict) and error.get("code") == -32603


def check_crash(reply: JsonObject, note: str) -> None:
    if CRASH in reply:
        raise AssertionError(
            explain(
                f"{note}。处理这条请求时，代码抛出了没有接住的异常",
                expected="正常返回结果，或者抛 ProtocolError",
                actual=reply[CRASH],
            )
        )


def result(reply: JsonObject, note: str = "") -> JsonObject:
    title = note or f"读取请求 {reply.get('id')} 的结果"
    check_crash(reply, title)
    if "error" in reply:
        raise AssertionError(explain(title, expected="带 result 的应答", actual=reply["error"]))
    return mapping(reply.get("result"), title)


def error_of(reply: JsonObject, note: str) -> JsonObject:
    check_crash(reply, note)
    error = reply.get("error")
    if not isinstance(error, dict):
        raise AssertionError(explain(note, expected="带顶层 error 的应答", actual=reply))
    return dict(error)


def error_code(reply: JsonObject, note: str) -> object:
    return error_of(reply, note).get("code")
