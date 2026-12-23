"""日志写到一半断电，汉字只写了一部分字节：按文本读和按字节读各会怎样。

运行：uv run python -m examples.truncated
"""

import json
import tempfile
from pathlib import Path

# region make
lines = [json.dumps({"seq": seq, "text": "你好"}, ensure_ascii=False).encode() for seq in range(5)]
lines[2] = lines[2][: lines[2].index("好".encode()) + 2]  # 第 3 行只写到「好」的前两个字节
lines[3] = lines[3].replace("好".encode(), "好".encode()[:2])  # 第 4 行 JSON 完整，「好」缺一个字节
directory = tempfile.TemporaryDirectory()
path = Path(directory.name) / "events.jsonl"
path.write_bytes(b"\n".join(lines) + b"\n")
# endregion make


# region text
print("① open(path, encoding='utf-8')")
try:
    with open(path, encoding="utf-8") as file:
        for line in file:
            print("  读到：", line.rstrip("\n"))
except UnicodeDecodeError as error:
    print("  UnicodeDecodeError：", error)
# endregion text


# region replace
print("② 加上 errors='replace'")
with open(path, encoding="utf-8", errors="replace") as file:
    for number, line in enumerate(file, start=1):
        print(f"  第 {number} 行：", line.rstrip("\n"))
# endregion replace


# region bytes
print("③ open(path, 'rb')，一行一行解码")
with open(path, "rb") as file:
    for number, raw in enumerate(file, start=1):
        try:
            print(f"  第 {number} 行：", json.loads(raw.decode("utf-8")))
        except ValueError as error:  # UnicodeDecodeError 和 JSONDecodeError 都是它的子类
            print(f"  第 {number} 行是坏行：{type(error).__name__}")
# endregion bytes

directory.cleanup()
