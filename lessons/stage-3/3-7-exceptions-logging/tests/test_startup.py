import json
import re
from pathlib import Path
from types import ModuleType
from typing import Any
from uuid import uuid4

from lesson_kit import PythonResult, assert_equal, explain, run_python, target_dir

SECRET = f"fake-{uuid4().hex[:12]}"

# 在单独的进程里跑：根日志器和 sys.excepthook 是整个进程共用的
# 传进去的 stream 不是 sys.stdout：把输出写死到 sys.stdout 的配置，日志会跑到标准错误里
SETUP = f"""
import logging, sys
stream, sys.stdout = sys.stdout, sys.stderr
early = logging.getLogger("judge.early")
httpx = logging.getLogger("httpx")
SECRET = {SECRET!r}
import app_logging
app_logging.configure_logging(stream)
app_logging.configure_logging(stream)
"""

LOGS = (
    SETUP
    + """
app = logging.getLogger("judge.app")
early.info("early_info")
app.info("app_info")
app.debug("app_debug")
httpx.info("HTTP Request: GET https://api.example.com/?key=" + SECRET)
httpx.warning("httpx_warning")
logging.getLogger("httpcore.connection").info("httpcore_info")
try:
    {}["缺少的键"]
except KeyError:
    app.exception("job_failed")
"""
)

CRASH = (
    SETUP
    + """
def parse():
    raise ValueError("无法解析 " + SECRET)

def start():
    try:
        parse()
    except ValueError as error:
        raise RuntimeError("启动失败 " + SECRET) from error

start()
"""
)

INTERRUPT = SETUP + "raise KeyboardInterrupt\n"

THREAD = (
    SETUP
    + """
import threading

def export():
    raise OSError("写入失败 " + SECRET)

thread = threading.Thread(target=export)
thread.start()
thread.join()
"""
)

TASK = (
    SETUP
    + """
import asyncio, gc

async def refresh():
    raise ConnectionError("缓存断开 " + SECRET)

async def main():
    asyncio.create_task(refresh())
    await asyncio.sleep(0.01)
    gc.collect()

asyncio.run(main())
"""
)

# 照着 asyncio 调试模式报告耗时的写法记一条
SLOW = (
    SETUP
    + """
logging.getLogger("asyncio").warning(
    "Executing %s took %.3f seconds", "<Task pending name='load_report'>", 0.304
)
"""
)


def run(code: str) -> PythonResult:
    return run_python(["-c", code], cwd=target_dir(), timeout=8)


WRITE_ERROR = "--- Logging error ---"


def failed(note: str, expected: str, actual: str, stderr: str) -> AssertionError:
    """失败说明里带上标准错误的最后一条异常，以及它经过学习者代码的最后一行。"""
    if WRITE_ERROR in stderr:
        # logging 接住了写日志时的异常：异常在这一段里，后面还跟着调用栈和日志的参数
        stderr = stderr.split(WRITE_ERROR)[1].split("Call stack:")[0]
    lines = stderr.strip().splitlines()
    last = f"标准错误的最后一行是 {lines[-1]}" if lines else "标准错误也是空的"
    folder = target_dir().resolve()
    for index in range(len(lines) - 1, -1, -1):
        match = re.match(r'\s*File "(.+)", line (\d+), in ', lines[index])
        if match and Path(match[1]).parent.resolve() == folder:
            source = lines[index + 1].strip() if index + 1 < len(lines) else ""
            note += f"\n位置：{Path(match[1]).name} 第 {match[2]} 行：{source}"
            break
    return AssertionError(
        explain(note, expected=expected, actual="，".join(filter(None, [actual, last])))
    )


def rows(result: PythonResult, note: str) -> list[dict[str, Any]]:
    if WRITE_ERROR in result.stderr:
        raise failed(
            f"{note}。写日志时格式器或处理器抛出了异常，logging 接住它，"
            "只往标准错误打印一段，这条日志就丢了",
            "写日志不抛出异常",
            "",
            result.stderr,
        )
    values: list[dict[str, Any]] = []
    for line in result.stdout.splitlines():
        try:
            value = json.loads(line)
        except json.JSONDecodeError:
            value = None
        if not isinstance(value, dict):
            raise AssertionError(explain(note, expected="每行一个 JSON 对象", actual=line))
        values.append(value)
    if not values and re.search(r'^\{.*"event"', result.stderr, re.MULTILINE):
        raise AssertionError(
            explain(
                note,
                expected="日志写进传给 configure_logging 的 stream",
                actual="stream 里什么也没有，日志写到了 sys.stdout 或 sys.stderr",
            )
        )
    if not values:
        raise failed(
            note, "日志写进传给 configure_logging 的 stream", "stream 里什么也没有", result.stderr
        )
    return values


def test_configured(app_logging: ModuleType) -> None:
    """入口配置后每条日志只写一行 JSON，第三方库只留警告以上"""
    note = "调用两次 configure_logging，再由几个日志器各写几条日志"
    result = run(LOGS)
    if result.returncode != 0:
        raise failed(note, "不抛出异常", "", result.stderr)
    written = rows(result, note)
    assert_equal(
        "配置之前就创建的日志器照常输出，DEBUG 和 httpx、httpcore 的 INFO 不输出，每条只写一次",
        expected=["early_info", "app_info", "httpx_warning", "job_failed"],
        actual=[row.get("event") for row in written],
    )
    error = written[-1].get("error")
    assert_equal(
        "别处用 logger.exception 记的异常，也要写成 error 字段，不能把堆栈弄丢",
        expected="KeyError",
        actual=error.get("type") if isinstance(error, dict) else error,
    )


def raised_at(code: str, statement: str) -> str:
    """code 里抛出异常的那一行，写成「文件 第几行，在哪个函数」。"""
    lines = code.splitlines()
    [index] = [index for index, line in enumerate(lines) if line.strip().startswith(statement)]
    function = next(line for line in reversed(lines[:index]) if "def " in line)
    name = function.split("def ")[1].split("(")[0]
    return f"<string> 第 {index + 1} 行，{name}"


def last_place(error: dict[str, Any]) -> str:
    """异常树一个节点里最后一个栈帧的位置，写法和 raised_at 一样。"""
    frames = error.get("frames")
    if not isinstance(frames, list) or not frames or not isinstance(frames[-1], dict):
        return "没有栈帧（frames）"
    missing = [name for name in ("file", "function", "line") if name not in frames[-1]]
    if missing:
        return f"最后一个栈帧里没有 {'、'.join(missing)}"
    file = re.split(r"[\\/]", str(frames[-1]["file"]))[-1]
    return f"{file} 第 {frames[-1]['line']} 行，{frames[-1]['function']}"


def check_uncaught(code: str, note: str, kind: str, statement: str) -> dict[str, Any]:
    """只写了一条 ERROR 以上的日志，error 是 kind，位置指向 statement，哪里都没有异常消息。"""
    result = run(code)
    failures = [row for row in rows(result, note) if row.get("level") in ("ERROR", "CRITICAL")]
    if len(failures) != 1:
        raise failed(
            f"{note}，要写一条级别是 ERROR 或 CRITICAL 的日志",
            "1 条",
            f"{len(failures)} 条",
            result.stderr,
        )
    [row] = failures
    error = row.get("error")
    error = error if isinstance(error, dict) else {"type": error}
    assert_equal(
        f"{note}，日志的 error 字段要有异常类型，结构和 handle_request 记的一样",
        expected=kind,
        actual=error.get("type"),
    )
    assert_equal(
        f"{note}，error.frames 的最后一项要指向抛出异常的那一行",
        expected=raised_at(code, statement),
        actual=last_place(error),
    )
    places = [f"日志的 {name} 字段" for name, value in row.items() if SECRET in json.dumps(value)]
    if SECRET in result.stderr:
        places.append("标准错误")
    assert_equal(
        f"{note}。异常消息可能带着输入，不能出现在日志和标准错误里",
        expected="哪里都没有",
        actual="、".join(places) or "哪里都没有",
    )
    return row


def test_uncaught(app_logging: ModuleType) -> None:
    """主线程没人接住的异常写成一行 JSON，不带异常消息；Ctrl+C 照旧"""
    row = check_uncaught(
        CRASH, "主线程抛出了没人接住的 RuntimeError", "RuntimeError", "raise RuntimeError("
    )
    assert_equal("事件名固定", expected="uncaught_exception", actual=row.get("event"))
    cause = row["error"].get("cause")
    cause = cause if isinstance(cause, dict) else {}
    assert_equal(
        "主线程没人接住的 RuntimeError 由 ValueError 引起，error 要能追到原因和出错的函数",
        expected=("ValueError", raised_at(CRASH, "raise ValueError(")),
        actual=(cause.get("type"), last_place(cause)),
    )

    interrupted = run(INTERRUPT)
    assert_equal(
        "按 Ctrl+C（KeyboardInterrupt）不是故障，不写进日志",
        expected="",
        actual=interrupted.stdout.strip(),
    )
    if "KeyboardInterrupt" not in interrupted.stderr:
        raise failed(
            "按 Ctrl+C 时照旧交给 Python 处理",
            "标准错误里有 KeyboardInterrupt",
            "",
            interrupted.stderr,
        )


def test_background(app_logging: ModuleType) -> None:
    """线程和 asyncio 任务里没人接住的异常也写成一行 JSON，不带异常消息；asyncio 的其他日志照旧"""
    row = check_uncaught(THREAD, "另一个线程抛出了没人接住的 OSError", "OSError", "raise OSError(")
    assert_equal("事件名和主线程的一样", expected="uncaught_exception", actual=row.get("event"))
    check_uncaught(
        TASK,
        "asyncio 任务抛出 ConnectionError，没有人取它的结果，由名叫 asyncio 的日志器记录",
        "ConnectionError",
        "raise ConnectionError(",
    )
    note = "asyncio 日志器报告某一步占住事件循环多久，这类没有带异常的日志，内容不能变"
    assert_equal(
        note,
        expected=["Executing <Task pending name='load_report'> took 0.304 seconds"],
        actual=[row.get("event") for row in rows(run(SLOW), note)],
    )
