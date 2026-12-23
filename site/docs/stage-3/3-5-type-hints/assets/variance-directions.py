"""配图：ToolEvent 是 Event 的子类，换成容器和回调之后，哪个方向可以代替。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(title_size=24, node_size=18, sub_size=15, edge_label_size=15)

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = Diagram("外面包一层，谁能当谁用", "箭头从 A 指向 B：需要 B 的地方可以传 A", scheme="macaron")

LEFT, RIGHT, W, H = 40, 500, 300, 78
ROWS = [
    ("ToolEvent", "子类", "Event", "父类", "右", "子类可以当父类用"),
    ("Sequence[ToolEvent]", "只能读", "Sequence[Event]", "只能读", "右", "方向不变"),
    ("list[ToolEvent]", "能读也能写", "list[Event]", "能读也能写", "无", "都不行"),
    (
        "Callable[[ToolEvent], None]",
        "只会处理 ToolEvent",
        "Callable[[Event], None]",
        "什么事件都会处理",
        "左",
        "方向反过来",
    ),
]
NAMES = ["", "协变", "不变", "逆变"]
y = 116
for index, (a, a_note, b, b_note, way, label) in enumerate(ROWS):
    role = "lav" if index == 0 else ("mint" if way == "右" else "ext" if way == "无" else "apricot")
    left = d.box(LEFT, y, W, H, a, a_note, role=role)
    right = d.box(RIGHT, y, W, H, b, b_note, role=role)
    text = f"{NAMES[index]}：{label}" if NAMES[index] else label
    d.text(LEFT + W, y - 2, RIGHT - LEFT - W, 26, text, size=15, bold=index > 0, align="center")
    if way == "右":
        d.edge(left, right, src="R", dst="L")
    elif way == "左":
        d.edge(right, left, src="L", dst="R")
    else:
        d.edge(left, right, src="R", dst="L", dashed=True, arrow="none")
    y += 118

d.legend(40, y - 8, [("mint", "协变"), ("ext", "不变"), ("apricot", "逆变")])

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
