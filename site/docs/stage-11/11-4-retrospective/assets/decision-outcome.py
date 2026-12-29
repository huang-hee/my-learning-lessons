"""配图：决策好不好和结果好不好是两件事。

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

NAME = os.path.join(HERE, "decision-outcome")

d = Diagram("决策和结果，分开看", "先看在哪一列，再看在哪一行", scheme="macaron")

d.text(190, 118, 270, 28, "当时的理由站得住", size=17, bold=True, align="center")
d.text(490, 118, 270, 28, "当时没有想清楚", size=17, bold=True, align="center")
d.text(30, 190, 140, 28, "结果好", size=17, bold=True)
d.text(30, 330, 140, 28, "结果不好", size=17, bold=True)

d.box(190, 155, 270, 100, "照旧", "记下依据和重新选的条件", role="mint")
d.box(490, 155, 270, 100, "碰巧没出事", "补上理由，不要当经验推广", role="note")
d.box(190, 295, 270, 100, "情况变了", "写新的决策记录，不责怪当时", role="lav")
d.box(490, 295, 270, 100, "补上漏掉的那一步", "当时能查到什么，却没有查", role="bad")

d.footer(30, 425, "读图：只按结果评价，右上角会被当成好做法，左下角会被当成错误。", w=740)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
