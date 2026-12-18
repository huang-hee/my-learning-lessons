"""配图：带参数的装饰器，三层函数各在什么时候执行，变量放在哪一层被谁共享。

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
NAME = os.path.join(HERE, "decorator-layers")

d = Diagram("带参数的装饰器有三层", "@retry(times=3, …) 写在 def load 上面时，每一层何时执行、变量被谁共享", scheme="macaron")

LABEL_W = 190
COLS = [250, 490, 730]  # 三列卡片的左边
COL_W, CARD_H, ROW_H, GAP = 220, 86, 126, 18
HEADS = ["什么时候执行", "放在这一层的变量", "被谁共享"]

for x, head in zip(COLS, HEADS, strict=True):
    d.text(x, 112, COL_W, 24, head, size=16, bold=True, align="center")

ROWS = [
    (
        "第一层",
        "retry(times=3, …)",
        "lav",
        [
            ("定义时，1 次", "执行 @ 后面的\nretry(times=3, …)"),
            ("times、on、\ndelays、sleep", "调用方给的配置"),
            ("所有被装饰的函数", "同一个 retry(...)\n装饰的都算"),
        ],
    ),
    (
        "第二层",
        "decorate(func)",
        "mint",
        [
            ("定义时，每个函数 1 次", "def load 执行完，\n拿到 load"),
            ("func", "被装饰的原函数"),
            ("一个函数的所有调用", "load 的第 1、2、3…\n次调用"),
        ],
    ),
    (
        "第三层",
        "wrapper(*args, **kwargs)",
        "key",
        [
            ("每次调用 load", "调用几次执行几次"),
            ("attempt", "这次调用试到第几次"),
            ("只有这一次调用", "下次调用重新开始"),
        ],
    ),
]

y = 146
firsts = []
for label, code, role, cards in ROWS:
    # 标签栏自己写字：band 自带的说明小字在正文栏宽度下太小
    d.band(40, y, COLS[-1] + COL_W + 20 - 40, ROW_H - GAP, "", label_w=LABEL_W)
    d.text(40, y + 22, LABEL_W, 26, label, size=17, bold=True, align="center")
    d.text(48, y + 52, LABEL_W - 16, 40, code, size=14, color=d.t.muted, align="center", valign="top")
    for index, (x, (title, detail)) in enumerate(zip(COLS, cards, strict=True)):
        cid = d.box(x, y + (ROW_H - GAP - CARD_H) / 2, COL_W, CARD_H, title, detail, role=role)
        if index == 0:
            firsts.append(cid)
    y += ROW_H

for (a, b), text in zip(zip(firsts, firsts[1:], strict=False), ["返回 decorate", "返回 wrapper"], strict=True):
    d.edge(a, b, label=text, src="B", dst="T")

bottom = d.panel(
    40,
    y + 4,
    COLS[-1] + COL_W - 20,
    "记次数的 attempt 要放在第三层",
    [
        "放到第二层：load 的各次调用共用一个 attempt，第一次调用把次数用完，第二次一失败就放弃。",
        "放到第一层：同一个 retry(...) 装饰的几个函数共用它，互相把次数用掉。",
    ],
)
d.legend(40, bottom + 20, [("lav", "第一层"), ("mint", "第二层"), ("key", "第三层：每次调用都执行"), ("edge", "外层返回里层")])
d.footer(40, bottom + 52, "读图：从上往下是从外到内的三层；越往里执行得越频繁，变量共享的范围越小。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
