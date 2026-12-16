"""配图：splitLines 收到三片文字时，每一片怎么处理、输出了哪些行、留下了什么（与参考答案逐步一致）。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import re
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "split-lines-steps")

CHUNKS = ["甲\r", "\n乙\n\n丙", "丁"]


def show(text: str) -> str:
    """把换行写成看得见的 \\r \\n"""
    return '"' + text.replace("\r", "\\r").replace("\n", "\\n") + '"'


# 按参考答案的逻辑一步步算出每一行的内容
rows = []
buffer, after_cr = "", False
for chunk in CHUNKS:
    text = buffer + (chunk[1:] if after_cr and chunk.startswith("\n") else chunk)
    after_cr = text.endswith("\r")
    parts = re.split(r"\r\n|\r|\n", text)
    buffer = parts.pop()
    rows.append((f"收到 {show(chunk)}", show(text), ", ".join(show(p) for p in parts) or "（没有）", show(buffer), after_cr))

d = Diagram("splitLines 一片一片地处理", f"三片文字 {'、'.join(show(c) for c in CHUNKS)} 依次到达，然后流结束", scheme="macaron")

COLS = [("收到的一片", 210), ("拼上 buffer\n去掉和 \\r 配对的 \\n", 240), ("输出的行", 220), ("留下的 buffer", 170), ("afterCR", 120)]
X0, Y0, RH = 40, 130, 70
x = X0
for title, w in COLS:
    d.box(x, Y0, w - 10, 60, title, role="soft", size=15)
    x += w

ROLES = ["white", "white", "mint", "peach", "white"]
for r, (chunk, text, out, buf, cr) in enumerate(rows):
    y = Y0 + 70 + r * RH
    x = X0
    for (title, w), value, role in zip(COLS, [chunk, text, out, buf, "是" if cr else "否"], ROLES):
        d.box(x, y, w - 10, RH - 10, value, role=role, size=16, bold=False)
        x += w

y = Y0 + 70 + len(rows) * RH
d.box(X0, y, COLS[0][1] - 10, RH - 10, "流结束（flush）", role="key", size=16)
d.box(X0 + COLS[0][1], y, COLS[1][1] - 10, RH - 10, "buffer 不是空的", role="white", size=16, bold=False)
d.box(X0 + COLS[0][1] + COLS[1][1], y, COLS[2][1] - 10, RH - 10, show(buffer), role="mint", size=16, bold=False)

d.text(
    X0,
    y + RH + 10,
    960,
    52,
    "读图：第 1 片末尾的 \\r 已经算作换行，第 2 片开头的 \\n 和它配对，被去掉；最后输出 甲、乙、空行、丙丁 四行。",
    size=15,
    color=d.t.muted,
    valign="top",
)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
