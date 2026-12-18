"""3.4 示例：用 eventlog.py 处理一份约 32 MB 的日志，看内存、文件和临时文件的变化。

pnpm lesson demo 3.4 运行参考答案；加 --mine 运行 workspace 里自己的代码。
日志在系统临时目录里现场生成，演示结束时删掉。内存用 tracemalloc 统计，只算 Python 分配的对象。
"""

import gc
import importlib
import io
import json
import os
import sys
import tempfile
import traceback
import tracemalloc
from collections.abc import Callable
from itertools import islice
from pathlib import Path
from types import ModuleType
from typing import Any

LESSON_DIR = Path(__file__).resolve().parent
TARGET = Path(os.environ.get("LESSON_TARGET") or LESSON_DIR / "solution").resolve()
LINES = 36_000
BAD_AT = {1000: "not json", 20000: '{"seq": 20000'}  # 这两行写成坏行


def load_eventlog() -> ModuleType:
    sys.path.insert(0, str(TARGET))
    try:
        return importlib.import_module("eventlog")
    finally:
        sys.path.remove(str(TARGET))


def make_log(path: Path) -> None:
    text = "字" * 300
    with open(path, "w", encoding="utf-8") as file:
        for seq in range(1, LINES + 1):
            line = BAD_AT.get(seq) or json.dumps(
                {"seq": seq, "type": "token", "text": text}, ensure_ascii=False
            )
            file.write(line + "\n")


def measured(call: Callable[[], Any]) -> tuple[Any, float]:
    gc.collect()
    tracemalloc.start()
    try:
        result = call()
        return result, tracemalloc.get_traced_memory()[1] / 1024 / 1024
    finally:
        tracemalloc.stop()


def open_count(path: Path) -> int:
    """指向 path、还没关的文件有几个（按文件描述符算：文本文件对象底下还套着两层，算一个）。"""
    gc.collect()
    return len(
        {
            obj.fileno()
            for obj in gc.get_objects()
            if isinstance(obj, io.IOBase)
            and not obj.closed
            and os.fspath(getattr(obj, "name", "")) == os.fspath(path)
        }
    )


def scene_read(eventlog: ModuleType, log: Path) -> None:
    print(f"\n① 读完整份日志（{log.stat().st_size / 1024 / 1024:.0f} MB，第 1000、20000 行是坏行）")
    bad: list[tuple[int, str]] = []

    def count() -> int:
        return sum(1 for _ in eventlog.read_events(log, lambda n, text: bad.append((n, text))))

    total, peak = measured(count)
    print(f"    事件 {total} 个，坏行 {[number for number, _ in bad]}，内存峰值 {peak:.1f} MB")


def scene_first(eventlog: ModuleType, log: Path) -> None:
    print("\n② 只取前 3 条，然后 close()")

    def take() -> tuple[Any, list[Any]]:
        events = eventlog.read_events(log, lambda n, text: None)
        return events, list(islice(iter(events), 3))

    (events, first), peak = measured(take)
    print(f"    取到 seq {[event['seq'] for event in first]}，内存峰值 {peak:.1f} MB")
    print(f"    close() 之前，日志文件开着 {open_count(log)} 个")
    close = getattr(events, "close", None)
    if close is None:
        print(f"    read_events 返回的是 {type(events).__name__}，没有 close()")
    else:
        close()
    print(f"    close() 之后，日志文件开着 {open_count(log)} 个")


def scene_batches(eventlog: ModuleType, log: Path) -> None:
    print("\n③ 每 5000 条一批写库，再看最后 2 条")

    def run() -> tuple[list[int], list[int]]:
        events = eventlog.read_events(log, lambda n, text: None)
        sizes = [len(batch) for batch in eventlog.batched(events, 5000)]
        last = eventlog.tail(eventlog.read_events(log, lambda n, text: None), 2)
        return sizes, [event["seq"] for event in last]

    (sizes, last), peak = measured(run)
    print(f"    每批的条数 {sizes}")
    print(f"    最后 2 条的 seq {last}，内存峰值 {peak:.1f} MB")


def scene_atomic(eventlog: ModuleType, log: Path) -> None:
    print("\n④ 用 atomic_writer 改写汇总文件，写到一半出错")
    summary = log.parent / "summary.json"
    summary.write_text('{"events": 0}', encoding="utf-8")
    try:
        with eventlog.atomic_writer(summary) as file:
            file.write('{"events": ')
            file.flush()
            print(f"    写到一半时，别人读到 {summary.read_text(encoding='utf-8')!r}")
            raise RuntimeError("统计中途出错")
    except RuntimeError as error:
        print(f"    with 抛出了 {error!r}")
    print(f"    出错之后，文件内容 {summary.read_text(encoding='utf-8')!r}")
    others = sorted(name for name in os.listdir(log.parent) if name not in (log.name, summary.name))
    print(f"    目录里多出来的文件 {others}")


def main() -> None:
    print(f"运行 {TARGET} 里的 eventlog.py")
    eventlog = load_eventlog()
    with tempfile.TemporaryDirectory(prefix="lesson-3.4-demo-") as directory:
        log = Path(directory) / "events.jsonl"
        make_log(log)
        for scene in (scene_read, scene_first, scene_batches, scene_atomic):
            try:
                scene(eventlog, log)
            except Exception as error:  # 自己的代码出错时，打印原因，接着演示下一幕
                frame = traceback.extract_tb(error.__traceback__)[-1]
                where = f"{Path(frame.filename).name} 第 {frame.lineno} 行"
                print(f"    这一幕出错了：{type(error).__name__}: {error}（{where}）")
    print("\n演示结束。")


if __name__ == "__main__":
    main()
