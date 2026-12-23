"""配图：任务的六种状态和它们之间的变化。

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
NAME = os.path.join(HERE, "job-states")

d = Diagram("任务的六种状态", "左边三种还没有结束，右边三种是终态，不会再变", scheme="macaron")

d.band(40, 120, 480, 330, "", label_w=480)
d.text(60, 128, 300, 26, "还没有结束", size=16, bold=True)
queued = d.box(60, 170, 170, 70, "queued", "排队，等名额", role="peach")
running = d.box(330, 170, 170, 70, "running", "占着一个名额", role="key", sub_color=d.t.bg)
retry = d.box(195, 340, 170, 70, "retry_wait", "等待重试，不占名额", role="apricot")

ok = d.box(620, 130, 170, 70, "succeeded", "成功", role="mint")
dead = d.box(620, 240, 170, 70, "dead_letter", "次数用完", role="bad")
gone = d.box(620, 370, 170, 70, "cancelled", "取消或关闭", role="note")

d.edge(queued, running, "有名额", src="R", dst="L")
d.edge(running, retry, "失败、超时", src="B", dst="R", points=[(415, 375)])
d.edge(retry, queued, "等待结束", src="L", dst="B", points=[(145, 375)])
d.edge(running, ok, src="R", dst="L", points=[(570, 205), (570, 165)])
d.edge(running, dead, src="R", dst="L", points=[(570, 205), (570, 275)])
d.line(520, 405, 620, 405, arrow="block", dashed=True)
d.text(528, 414, 90, 24, "三种都能", size=15)

d.footer(40, 476, "读图：retry_wait 不直接回到 running，要重新排队等名额。", w=740)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
