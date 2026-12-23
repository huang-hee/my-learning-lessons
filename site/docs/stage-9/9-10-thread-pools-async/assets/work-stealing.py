"""配图：ForkJoinPool 里每个线程一条自己的双端队列，自己从一头取，别人从另一头拿。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=14, edge_label_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "work-stealing")

d = Diagram("闲着的线程，去别人那里拿任务", "ForkJoinPool 的每个线程有自己的队列，用 8 万个数举例，切到 1 万个就不再切", scheme="macaron")


def worker(x, name, doing, tasks):
    d.group(x, 110, 340, 300, name, label_size=17)
    busy = d.box(x + 40, 150, 260, 60, "正在执行", doing, role="key", sub_color=d.t.bg)
    cells = []
    for i, task in enumerate(tasks):
        cells.append(d.box(x + 70, 250 + i * 48, 200, 48, task, role="lav" if task else "pending", shape="square", size=15))
    return busy, cells


a, mine = worker(40, "worker-1", "7 万到 8 万", ["6 万到 7 万", "4 万到 6 万", "0 到 4 万"])
b, empty = worker(430, "worker-2", "0 到 4 万（拿来的）", ["", "", ""])
d.edge(mine[0], a, src="T", dst="B")
d.text(222, 218, 150, 24, "自己从这头取", size=14)
d.edge(mine[2], b, src="R", dst="L", points=[(400, 370), (400, 180)])
d.text(410, 230, 90, 48, "从另一头\n拿最大的", size=14)
d.footer(40, 430, "读图：最早放进去的任务最大，被拿走一个，就够对方拆很久，两边很少碰到同一头。", w=730)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
