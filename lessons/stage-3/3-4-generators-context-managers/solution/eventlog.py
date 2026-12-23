"""流式处理 JSONL 事件日志：一行一个 JSON 对象，文件可能有几个 GB。

read_events 一次只读一行；batched、tail 只在内存里留一批、最后 n 条；
atomic_writer 写完才替换原文件，读者永远看不到写了一半的文件。
"""

import json
import os
import tempfile
from collections import deque
from collections.abc import Callable, Generator, Iterable, Iterator
from contextlib import contextmanager
from itertools import islice
from pathlib import Path
from typing import Any, TextIO

# region types
type Event = dict[str, Any]  # 一行解析出来的 JSON 对象
type BadLineHandler = Callable[[int, str], None]  # on_bad_line(行号, 这一行的文字)
# endregion types


# region read-events
def read_events(
    path: str | os.PathLike[str], on_bad_line: BadLineHandler
) -> Generator[Event, None, None]:
    """逐行产出事件。空行跳过；不是 JSON 对象的行交给 on_bad_line(行号, 去掉换行的文字)，接着读。

    行号从 1 开始，空行也算一行。
    """
    with open(path, "rb") as file:  # 按字节读：某一行的字节坏了，不影响别的行
        for number, raw in enumerate(file, start=1):
            if not raw.strip():
                continue
            try:
                event = json.loads(raw.decode("utf-8"))
            except ValueError:  # JSON 写错、字节不是 UTF-8 都是它的子类
                event = None
            if isinstance(event, dict):
                yield event
            else:
                on_bad_line(number, raw.decode("utf-8", errors="replace").rstrip("\r\n"))


# endregion read-events


# region batched
def batched[T](items: Iterable[T], size: int) -> Iterator[tuple[T, ...]]:
    """每 size 个一批产出元组，最后一批可以不满。size 小于 1 时调用就抛出 ValueError。"""
    if size < 1:
        raise ValueError(f"size 至少是 1，传入的是 {size}")
    return _batches(iter(items), size)


def _batches[T](iterator: Iterator[T], size: int) -> Iterator[tuple[T, ...]]:
    while batch := tuple(islice(iterator, size)):
        yield batch


# endregion batched


# region tail
def tail[T](items: Iterable[T], n: int) -> list[T]:
    """返回最后 n 个元素。只在内存里留 n 个，适合很长的输入。"""
    if n < 0:
        raise ValueError(f"n 不能是负数，传入的是 {n}")
    return list(deque(items, maxlen=n))


# endregion tail


# region atomic-writer
@contextmanager
def atomic_writer(path: str | os.PathLike[str]) -> Iterator[TextIO]:
    """with 块里写的内容先进临时文件，块正常结束才一次性替换 path。

    块里抛出异常时：path 保持原样，临时文件删掉，异常照常往外抛。
    """
    target = Path(path)
    # 临时文件和目标放在同一个目录：os.replace 只在同一个文件系统里是原子的
    fd, temp_name = tempfile.mkstemp(dir=target.parent, prefix=f".{target.name}.", suffix=".tmp")
    try:
        with open(fd, "w", encoding="utf-8") as file:
            yield file
            file.flush()
            os.fsync(file.fileno())  # 先同步临时文件，再替换目标路径
        os.replace(temp_name, target)
    except BaseException:
        # 接 BaseException：按 Ctrl+C（KeyboardInterrupt）时也要删掉临时文件。
        # missing_ok：异常落在替换之后时临时文件已经改名，不能让 FileNotFoundError 盖住原来的异常
        Path(temp_name).unlink(missing_ok=True)
        raise


# endregion atomic-writer
