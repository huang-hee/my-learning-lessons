"""配图：结论、风险、能力缺口都指向下一步，下一步写清怎样算完成。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=14, edge_label_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))

NAME = os.path.join(HERE, "plan-links")

d = Diagram("计划里的每一条，都通向一件事", "箭头上写的是字段名；checkPlan 检查它有没有指空", scheme="macaron")

ok = d.box(30, 130, 210, 70, "claims", "verified，核对过", role="mint")
todo = d.box(30, 225, 210, 70, "claims", "unverified，没核对", role="note")
risk = d.box(30, 320, 210, 70, "risks", "可能出的事", role="bad")
gap = d.box(30, 415, 210, 70, "能力缺口", "没有产物的能力", role="apricot")

files = d.box(530, 130, 240, 70, "打得开的文件", "测试、记录、代码", role="mint")
step = d.box(530, 270, 240, 170, "nextSteps", "action、owner\nsample、doneWhen", role="key")

d.edge(ok, files, "evidence", src="R", dst="L")
d.line(240, 260, 530, 320, arrow="block", points=[(400, 260), (400, 320)])
d.line(240, 355, 530, 355, arrow="block")
d.line(530, 390, 240, 450, arrow="block", points=[(400, 390), (400, 450)])
d.text(280, 234, 80, 26, "next", size=15)
d.text(280, 329, 80, 26, "next", size=15)
d.text(280, 456, 80, 26, "closes", size=15)

d.footer(30, 515, "读图：核对过的结论通向文件，其余的都连着一条下一步。closes 的方向相反，由下一步写它补哪个缺口。", w=740)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
