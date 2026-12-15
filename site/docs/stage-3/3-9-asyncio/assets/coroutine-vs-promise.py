"""配图：调用 async 函数后，函数体什么时候开始执行（JavaScript 与 Python 对比）。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=13)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "coroutine-vs-promise")

d = Diagram("调用 async 函数之后", "同样写 greet('A')，函数体从哪一刻开始执行", scheme="macaron")

COL_X = [200, 400, 600, 800]  # 四个时刻的卡片左边
COL_W, CARD_H = 180, 84
STEPS = ["① 调用 greet('A')", "② 调用返回", "③ await 返回值", "④ 等到结果"]

# 顶部的时刻标签和时间箭头
for x, label in zip(COL_X, STEPS, strict=True):
    d.text(x - 10, 114, COL_W + 20, 22, label, size=15, bold=True, align="center")
d.line(COL_X[0], 146, COL_X[-1] + COL_W, 146, arrow="block", color=d.t.stroke("ext"), width=1)
d.text(COL_X[-1] + COL_W - 60, 150, 60, 18, "时间", size=11, color=d.t.muted, align="right")

LANES = [
    (
        "JavaScript",
        "async function",
        [
            ("函数体立即执行", "执行到第一个\nawait 暂停", "key"),
            ("拿到 Promise", "函数已经在跑", "lav"),
            ("等 Promise 完成", "函数体继续执行", "lav"),
            ("拿到结果", "你好，A", "mint"),
        ],
    ),
    (
        "Python",
        "async def",
        [
            ("什么都没执行", "只创建了协程对象", "ext"),
            ("拿到协程对象", "函数体一行没跑", "ext"),
            ("函数体开始执行", "await 之后\n才开始跑", "key"),
            ("拿到结果", "你好，A", "mint"),
        ],
    ),
]

y = 170
for lane, sub, cards in LANES:
    d.band(40, y, COL_X[-1] + COL_W + 20 - 40, CARD_H + 40, lane, sub, label_w=140)
    ids = []
    for x, (title, detail, role) in zip(COL_X, cards, strict=True):
        ids.append(d.box(x, y + 20, COL_W, CARD_H, title, detail, role=role))
    for a, b in zip(ids, ids[1:], strict=False):
        d.edge(a, b, src="R", dst="L")
    y += CARD_H + 40 + 20

d.legend(
    40,
    y + 10,
    [("key", "函数体开始执行的时刻"), ("ext", "函数体还没执行"), ("edge", "时间先后")],
)
FOOTER = "读图：深蓝卡片是函数体开始执行的时刻，JavaScript 在第 ① 列，Python 在第 ③ 列。"
d.footer(40, y + 42, FOOTER)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
