"""配图：两条路径引入同一个库的不同版本，拆成模块前后各选中哪一个。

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
NAME = os.path.join(HERE, "conflict-paths")

d = Diagram("同一个库，两条路径要两个版本", "commons-text 要 commons-lang3 3.14.0，velocity 带的是 3.11", scheme="macaron")

d.group(40, 112, 800, 262, "一个模块，commons-text 写在前面")
a = d.box(70, 212, 130, 62, "notes", role="lav")
b = d.box(300, 160, 210, 62, "commons-text", "先声明", role="apricot")
c = d.box(300, 278, 210, 62, "velocity", "后声明", role="apricot")
x = d.box(610, 160, 200, 62, "lang3 3.14.0", "选中，第 2 层", role="mint")
y = d.box(610, 278, 200, 62, "lang3 3.11", "同在第 2 层，后声明", role="ext")
d.edge(a, b, src="R", dst="L", points=[(250, 243), (250, 191)])
d.edge(a, c, src="R", dst="L", points=[(250, 243), (250, 309)])
d.edge(b, x, src="R", dst="L")
d.edge(c, y, src="R", dst="L", dashed=True)

d.group(40, 400, 800, 262, "拆成两个模块，从 notes-cli 看")
a = d.box(60, 500, 120, 62, "notes-cli", role="lav")
k = d.box(230, 448, 130, 62, "notes-core", role="lav")
b = d.box(410, 448, 150, 62, "commons-text", role="apricot")
c = d.box(230, 566, 330, 62, "velocity", role="apricot")
x = d.box(620, 448, 200, 62, "lang3 3.14.0", "第 3 层，落选", role="ext")
y = d.box(620, 566, 200, 62, "lang3 3.11", "选中，第 2 层更近", role="peach")
d.edge(a, k, src="R", dst="L", points=[(205, 531), (205, 479)])
d.edge(a, c, src="R", dst="L", points=[(205, 531), (205, 597)])
d.edge(k, b, src="R", dst="L")
d.edge(b, x, src="R", dst="L", dashed=True)
d.edge(c, y, src="R", dst="L")

d.legend(40, 684, [("lav", "自己的模块"), ("apricot", "直接用到的库"), ("mint", "选中，能用"), ("peach", "选中，运行时出错")])
d.footer(40, 716, "读图：先比层数，近的赢；层数相同时先声明的赢。版本号大小不参与比较。", w=800)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
