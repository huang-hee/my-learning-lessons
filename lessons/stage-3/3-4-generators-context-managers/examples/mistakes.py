"""「常见错误」里的几种写法，逐个复现。运行：uv run python -m examples.mistakes"""

import json
import os
import tempfile
import tracemalloc
from contextlib import contextmanager
from itertools import islice
from pathlib import Path

start = os.getcwd()
directory = tempfile.TemporaryDirectory()
os.chdir(directory.name)  # 示例的文件都写在一个新的临时目录里

with open("big.jsonl", "w", encoding="utf-8") as file:
    for seq in range(36_000):
        file.write(json.dumps({"seq": seq, "text": "字" * 300}, ensure_ascii=False) + "\n")


# region readlines
def read_events(path):
    with open(path, encoding="utf-8") as file:
        for line in file.readlines():
            yield json.loads(line)


tracemalloc.start()
next(read_events("big.jsonl"))
print(f"① 只取 1 条，内存峰值 {tracemalloc.get_traced_memory()[1] / 1024 / 1024:.0f} MB")
tracemalloc.stop()
# endregion readlines

# region line-numbers
Path("gaps.jsonl").write_text('{"seq": 1}\n\n\nnot json\n', encoding="utf-8")
with open("gaps.jsonl", encoding="utf-8") as file:
    rows = (line for line in file if line.strip())
    for number, line in enumerate(rows, start=1):
        if not line.startswith("{"):
            print(f"② 坏行报在第 {number} 行，文件里它是第 4 行")
# endregion line-numbers

# region second-pass
events = (n for n in [1, 2, 3])
print("③ 一共", len(list(events)), "个，处理了", [n * 10 for n in events])
# endregion second-pass


# region late-check
def batched(items, size):
    if size < 1:
        raise ValueError("size 至少是 1")
    iterator = iter(items)
    while batch := tuple(islice(iterator, size)):
        yield batch


batches = batched([1, 2, 3], 0)
print("④ 调用 batched(items, 0)：没有报错")
try:
    next(batches)
except ValueError as error:
    print("④ 开始遍历时：ValueError", error)
# endregion late-check


# region not-closed
opened = []


def read_lines(path):
    file = open(path, encoding="utf-8")
    opened.append(file)  # 记下来，好看它关了没有
    for line in file:
        yield json.loads(line)
    file.close()


lines = read_lines("big.jsonl")
next(lines)
lines.close()
print("⑤ 生成器 close() 之后，文件关了吗：", opened[0].closed)
# endregion not-closed

# region half-char
Path("cut.jsonl").write_bytes(b'{"seq": 1}\n{"seq": 2, "text": "\xe5\xad\n{"seq": 3}\n')
try:
    with open("cut.jsonl", encoding="utf-8") as cut:
        print([line for line in cut])
except UnicodeDecodeError as error:
    print("⑥ 三行一行都没读到：UnicodeDecodeError", error.reason)
# endregion half-char


# region leftover
@contextmanager
def writer(path):
    temp = Path(f"{path}.tmp")
    with open(temp, "w", encoding="utf-8") as file:
        yield file
    os.replace(temp, path)


try:
    with writer("summary.json"):
        raise KeyboardInterrupt  # 按了 Ctrl+C
except KeyboardInterrupt:
    print("⑦ 目录里留下了", [path.name for path in Path().glob("*.tmp")])
# endregion leftover


# region swallowed
@contextmanager
def quiet_writer(path):
    temp = Path(f"{path}.tmp")
    try:
        with open(temp, "w", encoding="utf-8") as file:
            yield file
        os.replace(temp, path)
    except BaseException:
        temp.unlink()


with quiet_writer("report.json"):
    raise RuntimeError("统计中途出错")
print("⑧ 没有异常，report.json 存在吗：", Path("report.json").exists())
# endregion swallowed

opened[0].close()
os.chdir(start)
directory.cleanup()
