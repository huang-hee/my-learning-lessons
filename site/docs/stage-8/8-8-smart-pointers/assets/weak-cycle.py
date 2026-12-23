"""配图：互相用 Rc 持有，变量离开后强计数停在 1；回指改成 Weak，强计数能归零，另有主人的 v2 留下。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=15, edge_label_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "weak-cycle")

d = Diagram("成环以后，强计数到不了 0", "花括号结束以后，堆上的值还剩几个主人", scheme="macaron")


d.group(40, 110, 700, 236)
d.text(62, 122, 650, 26, "① 两边都用 Rc", size=17, bold=True)
a = d.box(66, 188, 210, 78, "知识库 travel", "强计数 1", role="peach")
b = d.box(504, 188, 210, 78, "制度 v2", "强计数 1", role="peach")
d.text(62, 302, 650, 28, "两个计数都停在 1，谁也不会释放，这块内存一直占着。", size=16)
d.edge(a, b, label="policies：Rc", src=(1, 0.25), dst=(0, 0.25))
d.edge(b, a, label="library：Rc", src=(0, 0.75), dst=(1, 0.75))

d.group(40, 366, 700, 352)
d.text(62, 378, 650, 26, "② 回指改成 Weak，v2 另有一个主人 kept", size=17, bold=True)
# 左边的盒子和右边两个一样高，四条线都能走直线
a = d.box(66, 424, 210, 218, "知识库 travel", "强计数 0，释放", role="mint")
v1 = d.box(504, 424, 210, 78, "制度 v1", "强计数 0，跟着释放", role="mint")
v2 = d.box(504, 564, 210, 78, "制度 v2", "kept 持有，强计数 1", role="peach")
for policy, top in ((v1, 0), (v2, 140)):
    d.edge(a, policy, label="policies：Rc", src=(1, (top + 19.5) / 218), dst=(0, 0.25))
    d.edge(policy, a, label="library：Weak", src=(0, 0.75), dst=(1, (top + 58.5) / 218), dashed=True)
d.text(62, 674, 650, 28, "Weak 不加强计数，知识库先释放。只归它的 v1 跟着释放，v2 等 kept。", size=16)

d.legend(40, 742, [("peach", "还占着内存"), ("mint", "已经释放")])
d.footer(40, 774, "读图：实线是强引用，虚线是弱引用。强引用都没了，才会释放。", w=700)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
