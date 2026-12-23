"""配图：同样的 filter、map 再取第一个，数组方法和流各按什么顺序执行。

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
NAME = os.path.join(HERE, "lazy-pull")

d = Diagram("流：终止操作来要，才取下一个元素", "filter 再 map，只要第一个结果，两种写法各做了几次", scheme="macaron")

TIMES = [50, 300, 200, 400]
CELL_W, CELL_H, ROW = 170, 46, 56


def cell(x, y, text, role):
    return d.box(x, y, CELL_W, CELL_H, text, role=role, shape="square")


def grid(y, title, order, results):
    """order[(元素, 步骤)] 是第几个执行；没有执行的画成虚线。"""
    d.group(40, y, 790, 340)
    d.text(60, y + 10, 740, 26, title, size=17, bold=True)
    for x, name in ((60, "源 times"), (260, "filter"), (460, "map")):
        d.text(x, y + 44, CELL_W, 24, name, size=15, align="center")
    d.text(650, y + 44, 170, 24, results[0], size=15, align="center")
    for i, ms in enumerate(TIMES):
        top = y + 74 + i * ROW
        read = (ms, "filter") in order
        previous = cell(60, top, str(ms), "peach" if read else "pending")
        for x, step in ((260, "filter"), (460, "map")):
            number = order.get((ms, step))
            if number is None:
                if not read:
                    cell(x, top, "没有执行", "pending")
                elif step == "map":
                    cell(x, top, "被 filter 挡住", "pending")
                continue
            node = cell(x, top, f"第 {number} 次", "lav" if step == "filter" else "mint")
            d.edge(previous, node, src="R", dst="L")
            previous = node
        label = results[1].get(ms)
        if label:
            node = d.box(660, top, 150, CELL_H, label, role="key", shape="square")
            d.edge(previous, node, src="R", dst="L")
    d.text(60, y + 304, 740, 26, results[2], size=15)


grid(
    110,
    "数组方法：times.filter(isLong).map(label)[0]",
    {(50, "filter"): 1, (300, "filter"): 2, (200, "filter"): 3, (400, "filter"): 4,
     (300, "map"): 5, (200, "map"): 6, (400, "map"): 7},
    ("[0]", {300: "300ms"}, "一列做完再做下一列，中间各产生一个新数组，共 7 次调用"),
)
grid(
    470,
    "流：stream().filter(…).map(…).findFirst()",
    {(50, "filter"): 1, (300, "filter"): 2, (300, "map"): 3},
    ("findFirst", {300: "300ms"}, "一行走完再取下一行，拿到第一个结果就停，共 3 次调用"),
)

d.legend(40, 830, [("peach", "读过的元素"), ("lav", "filter"), ("mint", "map"), ("key", "最后的结果"), ("pending", "没有执行")])
d.footer(40, 862, "读图：数字是第几次调用。流的 200 和 400 从来没有从源里取出来。", w=780)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
