"""另一种正确写法：文本方式打开，用 surrogateescape 保住坏字节，再由 encode 找出坏行。"""

import json
import os
import tempfile
from collections import deque
from contextlib import contextmanager, suppress
from itertools import count, islice, takewhile


def read_events(path, on_bad_line):
    with open(path, encoding="utf-8", errors="surrogateescape") as file:
        for number, line in zip(count(1), file, strict=False):
            if not line.strip():
                continue
            try:
                line.encode("utf-8")
                event = json.loads(line)
            except (UnicodeEncodeError, json.JSONDecodeError):
                on_bad_line(number, line.rstrip("\n"))
                continue
            if isinstance(event, dict):
                yield event
            else:
                on_bad_line(number, line.rstrip("\n"))


def batched(items, size):
    if size <= 0:
        raise ValueError("size 必须是正数")
    iterator = iter(items)
    return takewhile(len, (tuple(islice(iterator, size)) for _ in count()))


def tail(items, n):
    return list(deque(items, n))


@contextmanager
def atomic_writer(path):
    path = os.fspath(path)
    folder = os.path.dirname(path) or "."
    with tempfile.NamedTemporaryFile(
        "w", encoding="utf-8", dir=folder, prefix="writing-", delete=False
    ) as file:
        try:
            yield file
        except BaseException:
            file.close()
            os.unlink(file.name)
            raise
    try:
        os.rename(file.name, path)
    except OSError:
        with suppress(FileNotFoundError):
            os.unlink(file.name)
        raise
