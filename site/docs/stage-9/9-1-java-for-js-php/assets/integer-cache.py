"""配图：自动装箱时 -128 到 127 取缓存里的同一个对象，范围以外每次新建。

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
NAME = os.path.join(HERE, "integer-cache")

d = Diagram("装箱：小的数共用一个对象，大的数各建一个", "Boxing.java 里的 a、b、c、d 分别指向哪里", scheme="macaron")

d.text(60, 100, 240, 26, "变量", size=16, bold=True)
a = d.box(60, 140, 240, 54, "Integer a = 127", role="lav", shape="square")
b = d.box(60, 230, 240, 54, "Integer b = 127", role="lav", shape="square")
c = d.box(60, 330, 240, 54, "Integer c = 128", role="peach", shape="square")
e = d.box(60, 400, 240, 54, "Integer d = 128", role="peach", shape="square")

d.group(400, 100, 420, 200)
d.text(420, 108, 380, 26, "Integer 的缓存，每个数只有一个对象", size=16, bold=True)
d.box(420, 185, 80, 54, "-128", role="soft", shape="square")
d.box(510, 185, 60, 54, "…", role="soft", shape="square")
d.box(580, 185, 80, 54, "126", role="soft", shape="square")
hit = d.box(670, 185, 130, 54, "127", role="mint", shape="square")
d.edge(a, hit, src="R", dst="T")
d.edge(b, hit, src="R", dst="B")

new1 = d.box(420, 330, 380, 54, "Integer 128", "新建的对象", role="peach")
new2 = d.box(420, 400, 380, 54, "Integer 128", "又新建了一个", role="peach")
d.edge(c, new1, src="R", dst="L")
d.edge(e, new2, src="R", dst="L")

d.panel(40, 476, 780, "== 比较的是箭头指向的是不是同一个对象", [
    "a == b 是 true：两个箭头指向缓存里的同一个 127",
    "c == d 是 false：值一样，但是两个对象；比较值要用 equals",
])

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
