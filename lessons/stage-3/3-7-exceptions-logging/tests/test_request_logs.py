import asyncio
import io
import json
import logging
import sys
import traceback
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


def capture(request_logs: ModuleType) -> tuple[logging.Logger, io.StringIO]:
    stream = io.StringIO()
    logger = logging.Logger("judge.tools", level=logging.INFO)
    handler = call_within(lambda: request_logs.make_handler(stream), seconds=2)
    logger.addHandler(handler)
    logger.propagate = False
    return logger, stream


def records(stream: io.StringIO) -> list[dict[str, object]]:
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
                    "逐行解析工具日志", expected="每行一条 JSON 对象", actual="发现非 JSON 的行"
                )
            ) from None
        assert_equal("检查 JSON 顶层的结构", expected="dict", actual=type(value).__name__)
        result.append(value)
    return result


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


def test_once(request_logs: ModuleType) -> None:
    """每个失败的批次只记一次日志"""
    logger, stream = capture(request_logs)

    class Counter(logging.Handler):
        count = 0

        def emit(self, record: logging.LogRecord) -> None:
            self.count += 1

    counter = Counter()
    logger.addHandler(counter)
    asyncio.run(run_failure(request_logs, "req-once", logger))
    assert_equal("含两次工具失败的请求应只生成一条错误记录", expected=1, actual=counter.count)
    assert_equal(
        "配置的处理器只应该写一次失败事件", expected=1, actual=stream.getvalue().count(EVENT)
    )


def test_context(request_logs: ModuleType) -> None:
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
    actual = {row.get("event"): row.get("request_id") for row in records(stream)}
    expected = {
        "first-before": "req-first",
        "second-before": "req-second",
        "first-after": "req-first",
        EVENT: "req-first",
        "after-first": None,
        "second-after": "req-second",
        "after-second": None,
        "after-cancelled": None,
        "inner": "req-inner",
        "outer": "req-outer",
        "after-nested": None,
    }
    assert_equal("检查等待前后和请求退出后的请求编号", expected=expected, actual=actual)


def exception_frames(error: BaseException) -> list[dict[str, object]]:
    return [
        {"function": frame.f_code.co_name, "line": line}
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


def cause_types(node: object) -> list[object]:
    types: list[object] = []
    while isinstance(node, dict):
        types.append(node.get("type"))
        node = node.get("cause")
    return types


def test_json(request_logs: ModuleType) -> None:
    """日志每行都是 JSON，并保留异常组及每条原因链的类型和调用栈"""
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
    rows = records(stream)
    assert_equal(
        "一条日志可以读回含引号、换行的字段",
        expected={request_id},
        actual={str(row.get("request_id")) for row in rows},
    )
    snapshot = next((tree for error, tree in recorded if error is group), None)
    for row in rows:
        actual = row.get("error")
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
        assert_equal(
            "记录异常组、两个工具及可见原因的所有栈帧",
            expected=expected,
            actual=actual,
        )


def test_secret(request_logs: ModuleType, capsys: pytest.CaptureFixture[str]) -> None:
    """工具参数在日志里打码，异常消息、附注和原始参数不会输出"""
    logger, stream = capture(request_logs)
    seen: list[str] = []

    class Inspect(logging.Handler):
        def emit(self, record: logging.LogRecord) -> None:
            seen.append(repr(record.__dict__))

    logger.addHandler(Inspect())
    asyncio.run(run_failure(request_logs, "req-secret", logger))
    captured = capsys.readouterr()
    assert_equal(
        "记录和输出里都不应直接出现测试用的敏感值",
        expected=False,
        actual=SECRET in (stream.getvalue() + "".join(seen) + captured.out + captured.err),
    )
    assert_equal(
        "用固定值替代工具参数",
        expected={"[REDACTED]"},
        actual={str(row.get("arguments")) for row in records(stream)},
    )


def test_root() -> None:
    """导入与调用库代码不改变根日志器的配置"""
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
