"""判题自检：取消用例不误判正确写法，也能发现吞掉取消的写法。

不在判题范围内（判题只跑 tests/），由 CI 单独运行。变体由参考答案替换一段代码生成，
参考答案改了也不用同步。
"""

import os
import subprocess
import sys
from pathlib import Path

import pytest

LESSON_DIR = Path(__file__).resolve().parent.parent
SOLUTION = LESSON_DIR / "solution" / "fetcher.py"

TASK_GROUP_START = "    # region task-group"
TASK_GROUP_END = "    # endregion task-group"

# 换掉 task-group 这一段的写法
TASK_GROUP_BODIES = {
    # 正确：用 gather 并发
    "gather": """    return list(await asyncio.gather(*(fetch_one(url) for url in urls)))
""",
    # 正确：生产者把地址放进队列后正常结束，之后才被取消。它不是「吞掉了取消」
    "queue_producer": """    queue: asyncio.Queue[tuple[int, str]] = asyncio.Queue()
    results: list[FetchResult[T] | None] = [None] * len(urls)

    async def produce() -> None:
        for item in enumerate(urls):
            await queue.put(item)

    async def worker() -> None:
        while True:
            index, url = await queue.get()
            try:
                results[index] = await fetch_one(url)
            finally:
                queue.task_done()

    producer = asyncio.create_task(produce())
    workers = [asyncio.create_task(worker()) for _ in range(limit)]
    try:
        await producer
        await queue.join()
    finally:
        for w in [producer, *workers]:
            w.cancel()
        await asyncio.gather(producer, *workers, return_exceptions=True)
    return [r for r in results if r is not None]
""",
    # 错误：子任务吞掉取消，返回 Failed；外层照样抛 CancelledError
    "swallow_in_child": """    async def guarded(url: str) -> FetchResult[T]:
        try:
            return await fetch_one(url)
        except asyncio.CancelledError:
            return Failed(url, FailureReason.CONNECTION, "cancelled")

    async with asyncio.TaskGroup() as group:
        tasks = [group.create_task(guarded(url)) for url in urls]
    return [task.result() for task in tasks]
""",
}

# 错误：在 _request 的 timeout 块外面吞掉取消
SWALLOW_IN_REQUEST = (
    '        return Failed(url, FailureReason.CONNECTION, f"{type(error).__name__}: {error}")\n',
    '        return Failed(url, FailureReason.CONNECTION, f"{type(error).__name__}: {error}")\n'
    "    except asyncio.CancelledError:\n"
    '        return Failed(url, FailureReason.CONNECTION, "被取消")\n',
)


def make_variant(name: str, target: Path) -> None:
    source = SOLUTION.read_text(encoding="utf-8")
    if name in TASK_GROUP_BODIES:
        start = source.index(TASK_GROUP_START)
        end = source.index(TASK_GROUP_END) + len(TASK_GROUP_END)
        source = source[:start] + TASK_GROUP_BODIES[name] + source[end:]
    else:
        old, new = SWALLOW_IN_REQUEST
        assert old in source, "参考答案里找不到要替换的那一行，更新这里的变体"
        source = source.replace(old, new, 1)
    target.mkdir()
    (target / "fetcher.py").write_text(source, encoding="utf-8")


def judge_cancel(target: Path) -> int:
    """只跑取消用例，返回 pytest 的退出码：0 通过，1 有用例不通过。"""
    return subprocess.run(
        [
            sys.executable,
            "-m",
            "pytest",
            "-c",
            str(LESSON_DIR / "pyproject.toml"),
            str(LESSON_DIR / "tests"),
            "-k",
            "test_cancel",
            "-q",
            "-p",
            "no:cacheprovider",
        ],
        cwd=LESSON_DIR,
        env={**os.environ, "LESSON_TARGET": str(target)},
        capture_output=True,
        timeout=60,
        check=False,
    ).returncode


@pytest.mark.timeout(90)
@pytest.mark.parametrize(
    ("name", "expected"),
    [
        ("gather", 0),
        ("queue_producer", 0),
        ("swallow_in_child", 1),
        ("swallow_in_request", 1),
    ],
)
def test_cancel_judgement(tmp_path: Path, name: str, expected: int) -> None:
    target = tmp_path / name
    make_variant(name, target)
    assert judge_cancel(target) == expected
