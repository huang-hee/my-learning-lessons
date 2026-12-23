"""配图：同一次构建里，几处依赖请求的特性取并集，只编译一份。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=14, edge_label_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "feature-union")

d = Diagram("policy-data 只编译一份，特性取并集", "reader 的代码和清单一个字没改，看到的库却变多了", scheme="macaron")


d.group(40, 110, 780, 160)
d.text(60, 122, 600, 24, "cargo run -p reader", size=16, bold=True)
d.box(60, 170, 200, 56, "reader", "只开 travel", role="lav")
d.box(560, 156, 240, 40, "policy-data", role="mint", shape="square")
d.box(560, 196, 120, 44, "travel 开", role="ok", shape="square", bold=False)
d.box(680, 196, 120, 44, "finance 关", role="pending", shape="square", bold=False)
d.line(260, 198, 560, 198, arrow="block")
d.text(300, 170, 220, 22, "要 travel", size=15, align="center")

d.group(40, 290, 780, 250)
d.text(60, 302, 600, 24, "cargo run -p report", size=16, bold=True)
report = d.box(60, 350, 200, 56, "report", "只开 finance", role="peach")
reader2 = d.box(60, 460, 200, 56, "reader", "只开 travel", role="lav")
d.edge(report, reader2, src="B", dst="T", label="依赖")
d.box(560, 392, 240, 40, "policy-data", role="mint", shape="square")
d.box(560, 432, 120, 44, "travel 开", role="ok", shape="square", bold=False)
d.box(680, 432, 120, 44, "finance 开", role="ok", shape="square", bold=False)
d.line(260, 378, 560, 412, arrow="block", points=[(410, 378), (410, 412)])
d.text(270, 350, 140, 22, "要 finance", size=15, align="center")
d.line(260, 488, 560, 456, arrow="block", points=[(410, 488), (410, 456)])
d.text(270, 460, 140, 22, "要 travel", size=15, align="center")

d.legend(40, 560, [("ok", "编译进来"), ("pending", "没有编译")])
d.footer(40, 592, "读图：所以特性只应该增加能力。谁多开一个，同一次构建里别人用到的也是那一份。", w=780)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
