"""配图：同一件事停下、重启、发送中断，两种实现各存了什么。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。把 diagram-kit 的 scripts
目录加入 PYTHONPATH 后运行，在本目录生成同名 .drawio 和 .png。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=25, subtitle_size=16, node_size=18, sub_size=15, edge_label_size=16)

stem = Path(__file__).resolve().with_suffix("")
d = Diagram(
    "停下两次，两边各存了什么",
    "中间是发生的事，左边是手写版文件里的 step，右边是检查点里的 next",
    scheme="macaron",
)

ROWS = [
    ("查到制度，停下等人", "进程可以退出", "lav", '"waiting"', "制度原文也在文件里", '("ask",)', "带着一个 interrupt"),
    ("重启，收到同意", "先存决定，再去发送", "mint", '"sending"', "发送之前写进文件", '("deliver",)', "ask 重跑，这次拿到决定"),
    ("发送没有回应，进程没了", "不知道对方收到没有", "peach", '"sending"', "没有变", '("deliver",)', "没有变"),
    ("重启，用原来的键补发", "对方认得这个键，不会收两封", "mint", '"done"', "回执写进文件", "()", "回执写进状态"),
]
d.text(40, 108, 230, 30, "手写版 step", size=18, bold=True, align="center")
d.text(670, 108, 230, 30, "框架版 next", size=18, bold=True, align="center")
last = None
for number, (event, note, role, step, step_note, node, node_note) in enumerate(ROWS):
    y = 150 + number * 122
    center = d.box(320, y, 300, 76, event, note, role=role)
    left = d.box(40, y, 230, 76, step, step_note, role="white")
    right = d.box(670, y, 230, 76, node, node_note, role="white")
    d.edge(center, left, src="L", dst="R")
    d.edge(center, right, src="R", dst="L")
    if last:
        d.edge(last, center, src="B", dst="T")
    last = center

d.save(str(stem.with_suffix(".drawio")))
d.export(
    str(stem.with_suffix(".drawio")), str(stem.with_suffix(".png")), scale=d.scale_for(4000)
)
