"""配图：每次渲染都有自己的 count 和回调；三种写法下计时器调用的是哪一次的回调（与 examples/closures.mjs 的 ①② 一致）。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=14, edge_label_size=13)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "render-snapshots")

d = Diagram(
    "计时器调用的是哪一次渲染的回调",
    "useInterval(() => setCount(count + 1), 1000)，三种写法对比",
    scheme="macaron",
)

COL_X = [250, 490, 730]
W, H = 220, 76
RENDERS = [("挂载", "count = 0"), ("第 1 秒，计时器触发", "回调里的 count 是多少"), ("第 2 秒，计时器触发", "回调里的 count 是多少")]
heads = [d.box(x, 116, W, H, title, sub, role="key") for x, (title, sub) in zip(COL_X, RENDERS, strict=True)]
for a, b in zip(heads, heads[1:], strict=False):
    d.edge(a, b, src="R", dst="L")  # 时间先后

LANES = [
    (
        "依赖 []",
        "只在挂载时执行",
        [
            ("创建计时器", "记住挂载时的回调", "lav"),
            ("调挂载时的回调", "setCount(0 + 1)，count 变成 1", "lav"),
            ("还是挂载时的回调", "setCount(0 + 1)，count 停在 1", "bad"),
        ],
    ),
    (
        "依赖\n[callback, delay]",
        "按 ESLint 提示补全",
        [
            ("创建计时器", "从 0 开始计时", "lav"),
            ("没有触发", "组件每 0.3 秒渲染一次，每次都清掉重建", "bad"),
            ("还是没有触发", "计时永远到不了 1 秒", "bad"),
        ],
    ),
    (
        "useEffectEvent",
        "依赖只有 [delay]",
        [
            ("创建计时器", "之后不再重建", "lav"),
            ("调最近提交的回调", "setCount(0 + 1)，count 变成 1", "lav"),
            ("调最近提交的回调", "setCount(1 + 1)，count 变成 2", "ok"),
        ],
    ),
]

y = 222
for label, sub, cards in LANES:
    d.band(40, y, 920, H + 28, label, sub, label_w=190)
    for x, (title, detail, role) in zip(COL_X, cards, strict=True):
        d.box(x, y + 14, W, H, title, detail, role=role)
    y += H + 28 + 16

d.legend(40, y + 8, [("key", "时刻"), ("bad", "结果不对"), ("ok", "结果正确"), ("edge", "时间先后")])
d.footer(40, y + 40, "读图：每一列是同一个时刻；每一行是一种写法下，这个时刻计时器在做什么、调用的是哪一次的回调。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
