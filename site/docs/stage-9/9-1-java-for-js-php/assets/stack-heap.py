"""配图：rename 返回之前，栈上的变量和堆上的对象。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=14, edge_label_size=15, panel_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "stack-heap")

d = Diagram("变量在栈上，对象在堆上", "References.java 里 rename 快要返回的那一刻", scheme="macaron")

d.group(40, 100, 380, 430)
d.text(60, 110, 340, 26, "栈：每次方法调用一块", size=16, bold=True)
d.group(480, 100, 340, 430)
d.text(500, 110, 300, 26, "堆：new 出来的对象", size=16, bold=True)

d.text(60, 146, 340, 24, "main", size=16, bold=True)
d.box(60, 176, 340, 50, "count = 1", role="mint", shape="square")
first = d.box(60, 236, 340, 50, "first　引用", role="lav", shape="square")
second = d.box(60, 296, 340, 50, "second　引用", role="lav", shape="square")

d.text(60, 372, 340, 24, "rename(session, count)", size=16, bold=True)
session = d.box(60, 402, 340, 50, "session　引用，后来换了指向", role="peach", shape="square")
d.box(60, 462, 340, 50, "count = 99　自己的副本", role="mint", shape="square")

old = d.box(500, 215, 300, 92, "Session", 'title = "改过的标题"', role="lav")
new = d.box(500, 381, 300, 92, "Session", 'title = "再改一次"', role="peach")
d.edge(first, old, src="R", dst="L")
d.edge(second, old, src="R", dst="B")
d.edge(session, new, src="R", dst="L")

d.legend(40, 552, [("mint", "基本类型：直接放值"), ("lav", "main 的引用"), ("peach", "rename 自己的引用")])
d.footer(40, 584, "读图：参数是一份拷贝。改对象的字段，main 看得见；让参数指向别处，main 看不见。", w=780)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
