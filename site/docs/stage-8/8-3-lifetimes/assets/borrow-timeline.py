"""配图：按代码行画出 record、filter 和两次借用各自的有效范围。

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
NAME = os.path.join(HERE, "borrow-timeline")

d = Diagram("返回值能用多久，由签名决定借自谁", "竖条从哪一行开始、到哪一行结束，就是它的有效范围", scheme="macaron")

TOP, ROW_H = 176, 46
CODE_X, COL_X, COL_W, COL_STEP = 60, 452, 74, 90

d.group(40, 110, 380, 430)
d.text(CODE_X, 122, 340, 26, "代码（从上往下执行）", size=16, bold=True)
CODE = [
    'let record = String::from("travel/…");',
    "let selected = {",
    '    let filter = String::from("travel");',
    "    record_if_library(&record, &filter)",
    "};",
    'println!("…{selected:?}");',
    "}",
]
for i, line in enumerate(CODE):
    y = TOP + i * ROW_H
    if i % 2 == 0:
        d.box(48, y, 364, ROW_H, "", role="white", shape="square", extra="strokeColor=none;")
    text = line.replace("    ", "\u3000\u3000")
    d.text(CODE_X, y, 350, ROW_H, f"{i + 1}\u3000{text}", size=15)


def bar(col, start, end, role, title, sub):
    """一根竖条：start、end 是代码行号，两头都包含。"""
    x = COL_X + col * COL_STEP
    y = TOP + (start - 1) * ROW_H + 4
    h = (end - start + 1) * ROW_H - 8
    d.text(x - 8, 118, COL_W + 16, 50, f"{title}\n{sub}", size=14, bold=True, align="center")
    return d.box(x, y, COL_W, h, "", role=role)


d.group(432, 110, 388, 430)
bar(0, 1, 7, "peach", "record", "拥有文本")
bar(1, 3, 5, "peach", "filter", "拥有文本")
bar(2, 4, 6, "key", "&record", "范围是 'a")
bar(3, 4, 4, "lav", "&filter", "比完就还")

d.text(COL_X + 3 * COL_STEP - 14, TOP + 4 * ROW_H, 110, 44, "第 5 行\nfilter 被清理", size=14, color=d.t.muted, align="center")

d.panel(
    40,
    560,
    780,
    "编译器检查的是竖条之间的包含关系",
    [
        "&record 这条借用随返回值 selected 一直用到第 6 行，record 的竖条盖得住它，通过。",
        "如果签名把 filter 也标成 'a，&filter 也要撑到第 6 行，超出了 filter 的第 5 行，报 E0597。",
    ],
)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
