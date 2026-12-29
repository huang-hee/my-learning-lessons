"""配图：旧的决策记录不改正文，新的记录取代它。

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

NAME = os.path.join(HERE, "adr-chain")

d = Diagram("取舍变了，决策记录怎么接上", "旧的只改状态那一行，正文留着", scheme="macaron")

old = d.box(30, 140, 200, 84, "ADR 002", "事件流用 SSE", role="mint")
sign = d.box(300, 140, 200, 84, "条件变了", "要看到别处发起的任务", role="note")
new = d.box(570, 140, 200, 84, "ADR 007", "页面改走实时网关", role="lav")
old2 = d.box(30, 310, 200, 84, "ADR 002", "部分被 007 取代", role="white")
rest = d.box(300, 310, 200, 84, "仍然有效的部分", "网关到 Agent 用 SSE", role="mint")

d.edge(old, sign, src="R", dst="L")
d.edge(sign, new, src="R", dst="L", key=True)
d.edge(old, old2, src="B", dst="T")
d.text(140, 252, 160, 26, "只改状态行", size=15)
d.edge(old2, rest, src="R", dst="L")
d.edge(new, rest, src="B", dst="R", dashed=True)
d.text(540, 326, 60, 26, "沿用", size=15)

d.footer(30, 425, "读图：两份记录互相写着对方的编号，从哪一份读起都能找到另一份。", w=740)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
