"""同一份约 34 MB 的 JSONL 日志，整个读进来和一行一行读，内存峰值差多少。

运行：uv run python -m examples.memory
tracemalloc 只统计 Python 分配的对象；数字在不同机器上基本一致。
"""

import json
import tempfile
import tracemalloc
from pathlib import Path


def make_log(path):
    text = "字" * 300
    with open(path, "w", encoding="utf-8") as file:
        for seq in range(36_000):
            file.write(
                json.dumps({"seq": seq, "type": "token", "text": text}, ensure_ascii=False) + "\n"
            )


# region compare
def read_all(path):
    with open(path, encoding="utf-8") as file:
        return [json.loads(line) for line in file.read().splitlines()]


def read_lines(path):
    with open(path, encoding="utf-8") as file:
        for line in file:  # 文件对象本身就是迭代器，每次给出一行
            yield json.loads(line)


def peak_mb(count_events):
    tracemalloc.start()
    try:
        total = count_events()
        return total, tracemalloc.get_traced_memory()[1] / 1024 / 1024
    finally:
        tracemalloc.stop()


# endregion compare


# region run
with tempfile.TemporaryDirectory() as directory:
    path = Path(directory) / "events.jsonl"
    make_log(path)
    print(f"日志 {path.stat().st_size / 1024 / 1024:.0f} MB")
    total, peak = peak_mb(lambda: len(read_all(path)))
    print(f"整个读进来：{total} 个事件，内存峰值 {peak:.0f} MB")
    total, peak = peak_mb(lambda: sum(1 for _ in read_lines(path)))
    print(f"一行一行读：{total} 个事件，内存峰值 {peak:.1f} MB")
# endregion run
