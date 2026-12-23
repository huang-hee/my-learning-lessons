"""配图：只读视图和不可变副本，源列表改了之后各看到什么。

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
NAME = os.path.join(HERE, "view-or-copy")

d = Diagram("只读视图还连着源，副本已经断开", "source.add(\"c\") 之后，view 和 copy 各看到什么", scheme="macaron")

d.group(40, 110, 790, 150)
d.text(60, 120, 700, 26, "Collections.unmodifiableList(source)：在外面套一层", size=17, bold=True)
view = d.box(60, 170, 170, 62, "view", "add 会抛异常", role="lav")
source = d.box(330, 170, 170, 62, "source", "add 照常可用", role="peach")
data = d.box(600, 170, 200, 62, "a　b　c", "同一份数据", role="mint")
d.edge(view, source, "转发读取", src="R", dst="L")
d.edge(source, data, src="R", dst="L")

d.group(40, 280, 790, 150)
d.text(60, 290, 700, 26, "List.copyOf(source)：把元素复制进新列表", size=17, bold=True)
copy = d.box(60, 340, 170, 62, "copy", "add 会抛异常", role="lav")
own = d.box(600, 340, 200, 62, "a　b", "自己的一份", role="mint")
d.edge(copy, own, src="R", dst="L")

d.legend(40, 450, [("lav", "不能改的列表"), ("peach", "还能改的源列表"), ("mint", "元素存在这里")])
d.footer(40, 482, "读图：view 拦住的是拿着 view 的人，拦不住拿着 source 的人。", w=780)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
