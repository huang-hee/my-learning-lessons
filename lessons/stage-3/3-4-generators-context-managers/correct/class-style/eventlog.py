"""另一种正确写法：分批、分块写入都用类实现协议，临时文件放在目标目录里新建的子目录。"""

import json
import shutil
import tempfile
from collections import deque
from pathlib import Path


def read_events(path, on_bad_line, *, encoding="utf-8"):
    with Path(path).open("rb") as file:
        for number, raw in enumerate(file, 1):
            if raw.isspace():
                continue
            try:
                event = json.loads(str(raw, encoding))
                if not isinstance(event, dict):
                    raise ValueError("不是对象")
            except ValueError:
                on_bad_line(number, str(raw, encoding, "replace").strip("\r\n"))
                continue
            yield event


class Batches:
    def __init__(self, items, size):
        if size < 1:
            raise ValueError(f"size={size}")
        self.items = iter(items)
        self.size = size

    def __iter__(self):
        return self

    def __next__(self):
        batch = []
        while len(batch) < self.size:
            try:
                batch.append(next(self.items))
            except StopIteration:
                break
        if not batch:
            raise StopIteration
        return tuple(batch)


def batched(items, size):
    return Batches(items, size)


def tail(items, n):
    kept = deque(maxlen=n)
    kept.extend(items)
    return [*kept]


class atomic_writer:  # noqa: N801
    def __init__(self, path):
        self.target = Path(path)

    def __enter__(self):
        self.directory = Path(tempfile.mkdtemp(dir=self.target.parent))
        self.temp = self.directory / self.target.name
        self.file = self.temp.open("w", encoding="utf-8")
        return self.file

    def __exit__(self, exc_type, exc, traceback):
        try:
            self.file.close()
            if exc_type is None:
                self.temp.replace(self.target)
        finally:
            shutil.rmtree(self.directory, ignore_errors=True)
        return False
