import asyncio
import io
import json
import logging
import re
import sys
import traceback
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import ModuleType

import pytest
from lesson_kit import (
    assert_equal,
    assert_raises_async,
    await_within,
    call_within,
    explain,
    run_python,
    target_dir,
)

EVENT = "tool_batch_failed"
SECRET = "fake-private-tool-token"


@pytest.fixture(autouse=True)
def write_errors(monkeypatch: pytest.MonkeyPatch) -> list[BaseException]:
    """logging 会接住格式器和处理器的异常，只往标准错误打印一段。这里记下来，由 records 报出。"""
    errors: list[BaseException] = []

    def remember(handler: logging.Handler, record: logging.LogRecord) -> None:
        if error := sys.exception():
            errors.append(error)

    monkeypatch.setattr(logging.Handler, "handleError", remember)
    return errors


def capture(request_logs: ModuleType) -> tuple[logging.Logger, io.StringIO]:
    stream = io.StringIO()
    logger = logging.Logger("judge.tools", level=logging.INFO)
    handler = call_within(lambda: request_logs.make_handler(stream), seconds=2)
    if not isinstance(handler, logging.Handler):
        raise AssertionError(
            explain(
                "make_handler 要返回创建好的处理器"
                + ("，是不是忘了 return" if handler is None else ""),
                expected="logging.Handler 的实例",
                actual=f"返回了 {handler!r}",
            )
        )
    logger.addHandler(handler)
    logger.propagate = False
    return logger, stream


def records(stream: io.StringIO, write_errors: list[BaseException]) -> list[dict[str, object]]:
    if write_errors:
        raise write_errors[0]
    contents = stream.getvalue()
    if not contents:
        return []
    result: list[dict[str, object]] = []
    # JSON 字符串可以包含 U+2028、U+2029。日志处理器用 LF 结束一条记录。
    for line in contents.removesuffix("\n").split("\n"):
        try:
            value = json.loads(line)
        except json.JSONDecodeError:
            raise AssertionError(
                explain(
                    "make_handler 创建的处理器写出的每一行都要能单独解析",
                    expected="每行一条 JSON 对象",
                    actual=f"{line:.200}",
                )
            ) from None
        assert_equal("检查 JSON 顶层的结构", expected="dict", actual=type(value).__name__)
        result.append(value)
    return result


def failure_rows(rows: list[dict[str, object]]) -> list[dict[str, object]]:
    found = [row for row in rows if row.get("event") == EVENT]
    if not found:
        raise AssertionError(
            explain(
                f"批次失败时，handle_request 要用传进来的 logger 记一条 {EVENT}",
                expected=f"有一行的 event 是 {EVENT}",
                actual=f"写出的 event：{[row.get('event') for row in rows]}"
                if rows
                else "没有日志",
            )
        )
    return found


async def bad(arguments: str) -> str:
    def invalid_input() -> str:
        error = ValueError(f"无效参数 {arguments}\n伪造的下一行")
        error.add_note(f"参数附注 {arguments}")
        raise error

    try:
        try:
            raise OSError(f"读取字段失败 {arguments}")
        except OSError as cause:
            raise KeyError(f"未知字段 {arguments}") from cause
    except KeyError:
        return invalid_input()


async def down(arguments: str) -> str:
    try:
        raise TimeoutError(f"已隐藏的内部超时 {arguments}")
    except TimeoutError:
        raise ConnectionError(f"服务不可用 {arguments}") from None


async def run_failure(
    request_logs: ModuleType, request_id: str, logger: logging.Logger
) -> ExceptionGroup[Exception]:
    return await assert_raises_async(
        ExceptionGroup,
        request_logs.handle_request(request_id, [(bad, SECRET), (down, SECRET)], logger),
        note="记录失败后仍应把异常组原样抛给调用方",
        seconds=2,
    )


def test_once(request_logs: ModuleType, write_errors: list[BaseException]) -> None:
    """每个失败的批次只记一次日志，库代码不改根日志器的配置"""
    logger, stream = capture(request_logs)

    failures: list[str] = []

    class Inspect(logging.Handler):
        def emit(self, record: logging.LogRecord) -> None:
            # 请求开始、结束这类 INFO 可以另记，这里只看失败
            if record.levelno >= logging.ERROR or record.getMessage() == EVENT:
                failures.append(record.getMessage())

    logger.addHandler(Inspect())
    asyncio.run(run_failure(request_logs, "req-once", logger))
    assert_equal(
        "一个请求里有两次工具失败，整个批次只记一条失败日志（INFO 可以另记，不算在内）",
        expected=[EVENT],
        actual=failures,
    )
    assert_equal(
        f"make_handler 创建的处理器只写一行 {EVENT}",
        expected=1,
        actual=len(failure_rows(records(stream, write_errors))),
    )
    check_root_untouched()


def test_context(request_logs: ModuleType, write_errors: list[BaseException]) -> None:
    """两个交错请求的编号互不串线，请求退出后恢复原上下文"""
    logger, stream = capture(request_logs)

    async def check() -> None:
        first_inside = asyncio.Event()
        second_inside = asyncio.Event()
        allow_second = asyncio.Event()

        async def first(arguments: str) -> str:
            logger.info("first-before")
            first_inside.set()
            await second_inside.wait()
            logger.info("first-after")
            raise ValueError("第一个请求失败")

        async def second(arguments: str) -> str:
            await first_inside.wait()
            logger.info("second-before")
            second_inside.set()
            await allow_second.wait()
            logger.info("second-after")
            return "成功"

        async def serve_first() -> None:
            try:
                await request_logs.handle_request("req-first", [(first, "")], logger)
            except ExceptionGroup:
                pass
            finally:
                logger.info("after-first")
                allow_second.set()

        async def serve_second() -> None:
            await request_logs.handle_request("req-second", [(second, "")], logger)
            logger.info("after-second")

        await asyncio.gather(serve_first(), serve_second())

        async def cancelled(arguments: str) -> str:
            raise asyncio.CancelledError()

        try:
            await request_logs.handle_request("req-cancelled", [(cancelled, "")], logger)
        except asyncio.CancelledError:
            pass
        logger.info("after-cancelled")

        async def nested(arguments: str) -> str:
            async def inner(value: str) -> str:
                logger.info("inner")
                return value

            await request_logs.handle_request("req-inner", [(inner, arguments)], logger)
            logger.info("outer")
            return arguments

        await request_logs.handle_request("req-outer", [(nested, "ok")], logger)
        logger.info("after-nested")

    asyncio.run(await_within(check(), seconds=2, note="两个请求应能按同步点交错执行"))
    rows = records(stream, write_errors)
    expected = {
        "first-before": "req-first",
        "second-before": "req-second",
        "first-after": "req-first",
        "after-first": None,
        "second-after": "req-second",
        "after-second": None,
        "after-cancelled": None,
        "inner": "req-inner",
        "outer": "req-outer",
        "after-nested": None,
    }
    actual = {
        event: next(
            (row.get("request_id") for row in rows if row.get("event") == event), "没有写出"
        )
        for event in expected
    }
    wrong = [event for event in expected if actual[event] != expected[event]]
    assert_equal(
        "两个请求交错执行，每条日志要带自己那个请求的编号，请求之外是 None。编号不对的几条",
        expected={event: expected[event] for event in wrong},
        actual={event: actual[event] for event in wrong},
    )


def exception_frames(error: BaseException) -> list[dict[str, object]]:
    return [
        {
            "file": Path(frame.f_code.co_filename).name,
            "function": frame.f_code.co_name,
            "line": line,
        }
        for frame, line in traceback.walk_tb(error.__traceback__)
    ]


def exception_tree(error: BaseException) -> dict[str, object]:
    result: dict[str, object] = {"type": type(error).__name__, "frames": exception_frames(error)}
    cause = error.__cause__
    if cause is None and not error.__suppress_context__:
        cause = error.__context__
    if cause is not None:
        result["cause"] = exception_tree(cause)
    if isinstance(error, BaseExceptionGroup):
        result["children"] = [exception_tree(child) for child in error.exceptions]
    return result


def required_part(value: object) -> object:
    """只留练习要求的字段，文件只留文件名。多写的字段和多带的目录都不影响结果。"""
    if isinstance(value, list):
        return [required_part(item) for item in value]
    if not isinstance(value, dict):
        return value
    result = {
        key: required_part(value[key])
        for key in ("type", "file", "function", "line", "frames", "cause", "children")
        if key in value and value[key] not in (None, []) or key == "frames" and key in value
    }
    if isinstance(file := result.get("file"), str):
        result["file"] = re.split(r"[\\/]", file)[-1]
    return result


def check_time(row: dict[str, object]) -> None:
    text = str(row.get("time", "没有 time 字段"))
    try:
        moment = datetime.fromisoformat(text)
    except ValueError:
        moment = None
    if moment is None or moment.tzinfo is None:
        actual = text if moment is None else f"{text}（没有时区）"
    elif abs(datetime.now(UTC) - moment) > timedelta(minutes=1):
        actual = f"{text}，和记日志的时刻相差超过 1 分钟"
    else:
        return
    raise AssertionError(
        explain(
            "每行日志的 time 是记日志的时刻",
            expected="ISO 8601 字符串，带时区，例如 2026-03-05T08:00:00.123+00:00",
            actual=actual,
        )
    )


def cause_types(node: object) -> list[object]:
    types: list[object] = []
    while isinstance(node, dict):
        types.append(node.get("type"))
        node = node.get("cause")
    return types


def first_difference(expected: object, actual: object, path: str) -> tuple[str, object, object]:
    """两棵异常树第一处不一样的位置，说明里不用整棵打印。"""
    if isinstance(expected, dict) and isinstance(actual, dict):
        for key in expected | actual:
            if key not in expected:
                return f"{path}.{key}", "没有这个字段", actual[key]
            if key not in actual:
                return f"{path}.{key}", expected[key], "没有这个字段"
            if expected[key] != actual[key]:
                return first_difference(expected[key], actual[key], f"{path}.{key}")
    if isinstance(expected, list) and isinstance(actual, list) and len(expected) == len(actual):
        for index, (left, right) in enumerate(zip(expected, actual, strict=True)):
            if left != right:
                return first_difference(left, right, f"{path}[{index}]")
    return path, expected, actual


def test_json(request_logs: ModuleType, write_errors: list[BaseException]) -> None:
    """日志每行都是带时间的 JSON，保留异常组及每条原因链的类型和栈帧"""
    logger, stream = capture(request_logs)
    recorded: list[tuple[BaseExceptionGroup[BaseException], dict[str, object]]] = []

    class TracebackAtLog(logging.Handler):
        def emit(self, record: logging.LogRecord) -> None:
            error = sys.exception()
            if isinstance(error, BaseExceptionGroup):
                recorded.append((error, exception_tree(error)))

    logger.addHandler(TracebackAtLog())
    request_id = 'req-"一\n二\u2028三\u2029四"'
    group = asyncio.run(run_failure(request_logs, request_id, logger))
    rows = records(stream, write_errors)
    for row in rows:
        check_time(row)
    snapshot = next((tree for error, tree in recorded if error is group), None)
    for row in failure_rows(rows):
        assert_equal(
            f"{EVENT} 那一行要带着请求编号，编号里的引号、换行能原样读回",
            expected=request_id,
            actual=row.get("request_id"),
        )
        if not isinstance(row.get("error"), dict):
            raise AssertionError(
                explain(
                    f"{EVENT} 那一行要有 error 字段，保留异常组的结构",
                    expected="一个对象，有 type、frames、children",
                    actual=repr(row.get("error", "没有 error 字段")),
                )
            )
        actual = required_part(row["error"])
        expected = snapshot
        if expected is None:
            expected = exception_tree(group)
            frames = actual.get("frames") if isinstance(actual, dict) else None
            if isinstance(frames, list) and frames:
                # 离开 except 再打日志时，重抛可能给组本身追加栈帧。
                expected["frames"] = exception_frames(group)[-len(frames) :]
        children = actual.get("children") if isinstance(actual, dict) else None
        expected_children = expected.get("children")
        if (
            isinstance(children, list)
            and isinstance(expected_children, list)
            and len(children) == len(expected_children) == 2
        ):
            assert_equal(
                "第一个工具的日志应沿显式原因和未隐藏的上下文追到最初异常",
                expected=cause_types(expected_children[0]),
                actual=cause_types(children[0]),
            )
            assert_equal(
                "第二个工具的日志应省去 from None 隐藏的内部超时",
                expected=cause_types(expected_children[1]),
                actual=cause_types(children[1]),
            )
        if actual != expected:
            path, left, right = first_difference(expected, actual, "error")
            assert_equal(
                "记录异常组、两个工具及可见原因的所有栈帧，每帧有 file、function、line。"
                f"第一处不一致在 {path}",
                expected=left,
                actual=right,
            )


def test_secret(
    request_logs: ModuleType,
    capsys: pytest.CaptureFixture[str],
    write_errors: list[BaseException],
) -> None:
    """工具参数在日志里打码，异常消息、附注和原始参数不会输出"""
    logger, stream = capture(request_logs)
    places: list[str] = []

    class Inspect(logging.Handler):
        def emit(self, record: logging.LogRecord) -> None:
            for name, value in record.__dict__.items():
                if SECRET in repr(value):
                    places.append(f"{record.msg!r} 那条 LogRecord 的 {name} 属性")

    logger.addHandler(Inspect())
    asyncio.run(run_failure(request_logs, "req-secret", logger))
    captured = capsys.readouterr()
    rows = records(stream, write_errors)
    written = [
        f"{row.get('event')!r} 那一行的 {name} 字段"
        for row in rows
        for name, value in row.items()
        if SECRET in json.dumps(value)
    ]
    printed = [
        name
        for name, text in (("标准输出", captured.out), ("标准错误", captured.err))
        if SECRET in text
    ]
    assert_equal(
        "工具参数和异常消息里都放了一段假的密钥，它不能出现在日志和输出里",
        expected="哪里都没有",
        actual="、".join(written + places + printed) or "哪里都没有",
    )
    for row in failure_rows(rows):
        assert_equal(
            f"{EVENT} 那一行用固定值替代工具参数",
            expected="[REDACTED]",
            actual=row.get("arguments", "没有 arguments 字段"),
        )


def check_root_untouched() -> None:
    check = """
import asyncio
import io
import logging
import sys

root = logging.getLogger()
if sys.argv[1] == "preset":
    root.addHandler(logging.StreamHandler(io.StringIO()))
    root.setLevel(logging.CRITICAL)
def settings():
    return (tuple(root.handlers), tuple(root.filters), root.level,
            root.disabled, root.manager.disable)

before = settings()
import executor
import request_logs
after_import = settings()
sink = io.StringIO()
logger = logging.Logger("judge.root")
logger.addHandler(request_logs.make_handler(sink))

async def failing(arguments):
    raise ValueError("失败")
try:
    asyncio.run(request_logs.handle_request("root", [(failing, "")], logger))
except (ExceptionGroup, executor.ToolError):
    pass
print("导入：" + ("原样" if after_import == before else "被修改"))
print("调用：" + ("原样" if settings() == before else "被修改"))
"""
    for mode in ("empty", "preset"):
        result = run_python(["-c", check, mode], cwd=target_dir(), timeout=3)
        assert_equal(
            f"在根日志器状态为 {mode} 的进程里导入并运行一次",
            expected=["导入：原样", "调用：原样"],
            actual=result.stdout.splitlines()[-2:],
        )
