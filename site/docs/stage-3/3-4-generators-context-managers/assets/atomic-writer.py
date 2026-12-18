"""配图：atomic_writer 的几个时间点，临时文件和目标文件各是什么状态、读者读到什么。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "atomic-writer")

d = Diagram("atomic_writer 的几个时间点", "with atomic_writer(\"summary.json\") as file: …", scheme="macaron")

LABEL_W = 170
COLS = [230, 440, 650, 860]
COL_W, CARD_H, ROW_H, GAP = 190, 86, 124, 18
HEADS = ["① 进入 with", "② 块里写到一半", "③ 块正常结束", "③′ 块里抛出异常"]

for x, head in zip(COLS, HEADS, strict=True):
    d.text(x - 6, 112, COL_W + 12, 24, head, size=16, bold=True, align="center")

ROWS = [
    (
        "代码做了什么",
        [
            ("mkstemp", "在同一个目录\n建临时文件", "lav"),
            ("yield file", "调用方往临时\n文件里写", "lav"),
            ("flush、fsync、\n关闭、os.replace", "一步换成新文件", "lav"),
            ("关闭、删掉\n临时文件、raise", "异常照常往外抛", "lav"),
        ],
    ),
    (
        "临时文件",
        [
            ("空的", ".summary.json.…tmp", "ext"),
            ("写了一半", "只有自己在写", "ext"),
            ("变成了 summary.json", "原来的名字消失", "mint"),
            ("已删除", "不留在目录里", "mint"),
        ],
    ),
    (
        "读者读 summary.json",
        [
            ("旧内容", "完整", "mint"),
            ("旧内容", "完整", "mint"),
            ("新内容", "完整", "key"),
            ("旧内容", "完整", "mint"),
        ],
    ),
]

y = 146
for label, cards in ROWS:
    d.band(40, y, COLS[-1] + COL_W + 20 - 40, ROW_H - GAP, "", label_w=LABEL_W)
    d.text(40, y, LABEL_W, ROW_H - GAP, label, size=16, bold=True, align="center")
    for x, (title, detail, role) in zip(COLS, cards, strict=True):
        d.box(x, y + (ROW_H - GAP - CARD_H) / 2, COL_W, CARD_H, title, detail, role=role)
    y += ROW_H

# 两种结局之间的竖线：③ 和 ③′ 只会发生一个
split_x = COLS[3] - 10
d.line(split_x, 112, split_x, y - GAP, dashed=True)

bottom = d.panel(
    40,
    y + 4,
    COLS[-1] + COL_W - 20,
    "为什么读者永远读不到写了一半的文件",
    [
        "从头到尾只有临时文件被写；summary.json 只在 os.replace 那一刻变，要么是旧的，要么是新的。",
        "os.replace 只在同一个文件系统里是原子的，所以临时文件建在目标文件所在的目录里。",
    ],
)
d.legend(40, bottom + 20, [("mint", "旧内容或已收尾"), ("key", "新内容"), ("ext", "只有写的人看得到"), ("line-dashed", "③ 和 ③′ 只会发生一个")])
d.footer(40, bottom + 52, "读图：从左往右是时间；第三行是这一刻另一个进程打开 summary.json 读到的内容。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
