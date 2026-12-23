"""配图：PolicyRef 的三个字段各是一个指针加长度，指向同一份原文。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=14, edge_label_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "policy-ref-memory")

d = Diagram("PolicyRef 里没有文字，只有三组地址和长度", "解析 travel/expense-policy@v2，一次复制都没有", scheme="macaron")

CELL_W, CELL_H = 86, 44


def cells(x, y, values, role):
    boxes = [
        d.box(x + i * CELL_W, y, CELL_W, CELL_H, value, role=role, shape="square", bold=False)
        for i, value in enumerate(values)
    ]
    return boxes[0]


d.group(40, 110, 780, 104)
d.text(60, 122, 200, 24, "栈：原文的所有者", size=16, bold=True)
d.text(60, 154, 200, 24, "record", size=16, bold=True)
d.text(60, 177, 200, 20, "String · 24 字节", size=14, color=d.t.muted)
owner = cells(250, 152, ["指针", "长 24", "容量 24"], "peach")

d.group(40, 234, 780, 116)
d.text(500, 244, 300, 24, "堆：文本只有一份", size=16, bold=True, align="right")
x, parts = 80, {}
for text, size, offset in [("travel", 6, "0"), ("/", 1, ""), ("expense-policy", 14, "7"), ("@", 1, ""), ("v2", 2, "22")]:
    width = size * 28 + (12 if size == 1 else 0)
    d.text(x + 4, 266, 30, 20, offset, size=14, color=d.t.muted)
    parts[text] = (d.box(x, 288, width, CELL_H, text, role="mint", shape="square"), x, width)
    x += width

d.group(40, 370, 780, 178)
d.text(60, 514, 500, 24, "栈：policy，类型 PolicyRef<'a>，共 48 字节", size=16, bold=True)
for bx, target, name, size in [(70, "travel", "library", 6), (320, "expense-policy", "document", 14), (590, "v2", "version", 2)]:
    first = cells(bx, 414, ["指针", f"长 {size}"], "lav")
    d.text(bx, 462, 172, 22, name, size=16, bold=True)
    d.text(bx, 484, 172, 20, "&'a str · 16 字节", size=14, color=d.t.muted)
    cell, cx, cw = parts[target]
    d.edge(first, cell, src="T", dst="B" if target == "v2" else ((bx + CELL_W / 2 - cx) / cw, 1))
d.edge(owner, parts["travel"][0], src="B", dst="T", points=[(293, 224), (164, 224)])

d.legend(40, 566, [("peach", "拥有文本"), ("lav", "借来的切片"), ("mint", "文本字节")])
d.footer(40, 596, "读图：'a 表示这三个字段都指着同一份原文，record 被清理后，policy 就不能再用。", w=780)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
