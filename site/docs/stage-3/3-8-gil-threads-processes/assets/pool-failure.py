"""配图：一项抛异常只影响自己；工作进程退出，整个进程池都不能再用。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(title_size=24, node_size=18, sub_size=15, edge_label_size=15)

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = Diagram(
    "一项失败，和整个池失败",
    "提交 4 项给一个工作进程，第 1 项出问题（从第 0 项数起）",
    scheme="macaron",
)

LEFT, RIGHT, W, H, STEP = 40, 440, 350, 60, 92
columns = [
    (
        LEFT,
        "第 1 项抛出 ValueError",
        [
            ("第 0 项", "返回结果", "mint"),
            ("第 1 项", "result() 抛出 ValueError", "key"),
            ("第 2、3 项", "照常执行，返回结果", "mint"),
            ("进程池", "还能继续提交任务", "mint"),
        ],
        ("run_cpu 返回 4 条结果", "其中 1 条带着 error", "lav"),
    ),
    (
        RIGHT,
        "第 1 项让工作进程退出",
        [
            ("第 0 项", "返回结果", "mint"),
            ("第 1 项", "BrokenProcessPool", "key"),
            ("第 2、3 项", "没有执行，也是 BrokenProcessPool", "key"),
            ("进程池", "再提交，仍是 BrokenProcessPool", "key"),
        ],
        ("run_cpu 抛出 BrokenProcessPool", "由调用方决定要不要整批重来", "lav"),
    ),
]
for x, title, rows, (result, detail, role) in columns:
    d.text(x, 104, W, 26, title, size=18, bold=True, align="center")
    boxes = [
        d.box(x + 10, 142 + i * STEP, W - 20, H, name, sub, role=color)
        for i, (name, sub, color) in enumerate(rows)
    ]
    boxes.append(d.box(x + 10, 142 + len(rows) * STEP, W - 20, H, result, detail, role=role))
    for a, b in zip(boxes, boxes[1:], strict=False):
        d.edge(a, b, src="B", dst="T")

d.legend(40, 142 + 5 * STEP + 4, [("mint", "正常"), ("key", "失败"), ("lav", "run_cpu 的结局")])

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
