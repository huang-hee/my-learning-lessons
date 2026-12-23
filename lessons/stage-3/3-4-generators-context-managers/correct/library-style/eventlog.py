"""另一种正确写法：分批直接用 itertools.batched，读文件拆成几个小生成器，按 pathlib 写。"""

import itertools
import json
import logging
import uuid
from collections import deque
from collections.abc import Callable, Generator, Iterable, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any, TextIO

logger = logging.getLogger(__name__)


def numbered_lines(path: str | Path) -> Generator[tuple[int, bytes], None, None]:
    with open(path, mode="rb") as file:
        yield from enumerate(file, start=1)


def read_events(
    path: str | Path, on_bad_line: Callable[[int, str], None]
) -> Generator[dict[str, Any], None, None]:
    lines = numbered_lines(path)
    try:
        for number, raw in lines:
            if not raw.strip():
                continue
            try:
                match json.loads(raw):
                    case dict() as event:
                        pass
                    case _:
                        raise ValueError("不是对象")
            except ValueError:
                logger.debug("第 %d 行是坏行", number)
                on_bad_line(number, raw.decode(errors="replace").rstrip())
            else:
                yield event
    finally:
        lines.close()


def batched[T](items: Iterable[T], size: int) -> Iterator[tuple[T, ...]]:
    # itertools.batched 自己就在调用时检查 n，小于 1 抛出 ValueError
    return itertools.batched(items, size)


def tail[T](items: Iterable[T], n: int) -> list[T]:
    return list(deque(items, maxlen=n))


@contextmanager
def atomic_writer(path: str | Path) -> Iterator[TextIO]:
    target = Path(path).resolve()
    temp = target.with_name(f".{target.name}.{uuid.uuid4().hex}")
    try:
        with temp.open("x", encoding="utf-8") as file:
            yield file
        temp.rename(target)
    except:  # noqa: E722  什么都不写等于接 BaseException
        temp.unlink(missing_ok=True)
        raise
