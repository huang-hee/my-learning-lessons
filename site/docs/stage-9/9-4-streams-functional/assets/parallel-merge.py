"""配图：并行流拆成几段各算各的，再合并；写共享列表时会互相覆盖。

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
NAME = os.path.join(HERE, "parallel-merge")

d = Diagram("并行流：先拆开，各算各的，最后合并", "为什么 toList 没事，往外面的 ArrayList 写就丢元素", scheme="macaron")


def workers(y):
    source = d.box(60, y + 70, 130, 62, "0～99999", "拆成几段", role="peach")
    nodes = []
    for i, name in enumerate(("线程 A", "线程 B", "线程 C")):
        node = d.box(260, y + i * 70, 150, 56, name, f"第 {i + 1} 段", role="lav")
        d.edge(source, node, src="R", dst="L", points=[(225, y + 101), (225, y + i * 70 + 28)])
        nodes.append(node)
    return nodes


d.group(40, 110, 790, 280)
d.text(60, 120, 740, 26, "collect、toList：每个线程有自己的列表", size=17, bold=True)
result = d.box(690, 230, 120, 62, "结果", "顺序不变", role="key")
for i, node in enumerate(workers(160)):
    own = d.box(480, 160 + i * 70, 140, 56, "自己的列表", "没人来抢", role="mint")
    d.edge(node, own, src="R", dst="L")
    d.edge(own, result, src="R", dst="L", points=[(655, 160 + i * 70 + 28), (655, 261)])

d.group(40, 410, 790, 280)
d.text(60, 420, 740, 26, "forEach(n -> shared.add(n))：同时写一个 ArrayList", size=17, bold=True)
shared = d.box(520, 530, 290, 62, "shared", "两个线程读到同一个 size，写进同一格", role="note")
for i, node in enumerate(workers(460)):
    d.edge(node, shared, src="R", dst="L", points=[(465, 460 + i * 70 + 28), (465, 561)])

d.legend(40, 710, [("peach", "源"), ("lav", "公共线程池里的线程"), ("mint", "各自的中间结果"), ("note", "共享的列表")])
d.footer(40, 742, "读图：上半部分按段的先后合并，所以结果有序；下半部分后写的盖掉先写的。", w=780)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
