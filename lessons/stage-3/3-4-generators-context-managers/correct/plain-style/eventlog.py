"""另一种正确写法：readline 手动循环，自己攒一批，临时文件名自己拼，用 finally 清理。"""

import json
import os
from contextlib import contextmanager


def parse(raw):
    try:
        value = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return None
    return value if type(value) is dict else None


def read_events(path, on_bad_line):
    file = open(path, "rb")
    try:
        number = 0
        while True:
            raw = file.readline()
            if raw == b"":
                break
            number += 1
            if raw.strip() == b"":
                continue
            event = parse(raw)
            if event is None:
                text = raw.decode("utf-8", errors="backslashreplace")
                on_bad_line(number, text.rstrip("\n").rstrip("\r"))
            else:
                yield event
    finally:
        file.close()


def batched(items, size):
    if size < 1:
        raise ValueError("size 太小")

    def generate():
        batch = []
        for item in items:
            batch.append(item)
            if len(batch) == size:
                yield tuple(batch)
                batch = []
        if batch:
            yield tuple(batch)

    return generate()


def tail(items, n):
    if n == 0:
        for _ in items:
            pass
        return []
    kept = []
    for item in items:
        kept.append(item)
        if len(kept) > n:
            kept.pop(0)
    return kept


@contextmanager
def atomic_writer(path):
    temp = f"{path}.{os.getpid()}.tmp"
    try:
        with open(temp, "w", encoding="utf-8") as file:
            yield file
        os.replace(temp, path)
    finally:
        if os.path.exists(temp):
            os.remove(temp)
