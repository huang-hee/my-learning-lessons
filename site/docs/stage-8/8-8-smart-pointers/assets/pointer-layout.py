"""配图：Box、Rc<RefCell<…>>、Arc<Mutex<…>> 在栈和堆上各占什么。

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
NAME = os.path.join(HERE, "pointer-layout")

d = Diagram("句柄在栈上，数据和计数在堆上", "Box 只存数据，Rc 和 Arc 在数据前面多存两个计数", scheme="macaron")

STACK_X, HEAP_X, CELL_H = 140, 350, 42


def cells(x, y, items):
    """并排的几格（文字、角色、宽度），返回第一格和最后一格。"""
    drawn = []
    for value, role, width in items:
        drawn.append(d.box(x, y, width, CELL_H, value, role=role, shape="square", bold=False))
        x += width
    return drawn[0], drawn[-1]


def stage(y, h, title):
    d.group(40, y, 780, h)
    d.text(60, y + 10, 740, 24, title, size=16, bold=True)
    d.text(STACK_X, y + 38, 100, 22, "栈", size=15, color=d.t.muted)
    d.text(HEAP_X, y + 38, 200, 22, "堆", size=15, color=d.t.muted)


def name(y, text):
    d.text(60, y, 78, CELL_H, text, size=16, bold=True)


stage(110, 122, "① 规则链：每个 Box 指向下一个节点")
name(172, "source")
_, head = cells(STACK_X, 172, [("v2", "mint", 44), ("650", "mint", 50), ("指针", "peach", 56)])
first, link = cells(HEAP_X, 172, [("v1", "mint", 60), ("500", "mint", 60), ("指针", "peach", 60)])
last, _ = cells(HEAP_X + 250, 172, [("End", "mint", 80)])
d.edge(head, first, src="R", dst="L")
d.edge(link, last, src="R", dst="L")

stage(248, 178, "② Rc<RefCell<HashMap>>：同一线程的两个句柄")
name(310, "表单")
form, _ = cells(STACK_X, 310, [("指针", "peach", 70)])
name(366, "侧栏")
side, _ = cells(STACK_X, 366, [("指针", "peach", 70)])
heap, _ = cells(HEAP_X, 338, [("强计数 2", "lav", 90), ("弱计数 0", "lav", 90), ("借用标记", "key", 90), ("HashMap", "mint", 110)])
d.edge(form, heap, src="R", dst=(0, 0.28), points=[(280, 331), (280, 350)])
d.edge(side, heap, src="R", dst=(0, 0.72), points=[(280, 387), (280, 368)])

stage(442, 178, "③ Arc<Mutex<HashMap>>：两个线程各有一个句柄")
name(504, "线程 A")
one, _ = cells(STACK_X, 504, [("指针", "peach", 70)])
name(560, "线程 B")
two, _ = cells(STACK_X, 560, [("指针", "peach", 70)])
heap, _ = cells(
    HEAP_X,
    532,
    [("强计数 2", "lav", 90), ("弱计数 0", "lav", 90), ("锁和中毒标记", "key", 136), ("HashMap", "mint", 110)],
)
d.edge(one, heap, src="R", dst=(0, 0.28), points=[(280, 525), (280, 544)])
d.edge(two, heap, src="R", dst=(0, 0.72), points=[(280, 581), (280, 562)])

d.legend(40, 640, [("peach", "指针"), ("mint", "数据"), ("lav", "所有者计数"), ("key", "谁能访问")])
d.footer(40, 672, "读图：克隆 Rc 或 Arc 只多出一个指针，并把强计数加一，HashMap 始终只有一份。", w=780)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
