"""配图：从点击批准到出工单，每一跳带着哪些编号。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(subtitle_size=15, node_size=17, sub_size=14, edge_label_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "journey")

d = Diagram("从点击批准到出工单，每一跳带哪些编号", "时间从上往下；省去了中间的 Rust Edge", scheme="macaron")

WEB, BFF, AGENT, GO = 110, 330, 550, 760
TOP, BOTTOM = 120, 790
for x, name, role in ((WEB, "工作台", "peach"), (BFF, "Node BFF", "lav"), (AGENT, "Agent Core", "apricot"), (GO, "Go 执行器", "key")):
    d.box(x - 65, TOP, 130, 44, name, role=role)
    # Agent Core 确认授权后不再参与，生命线到那里为止，免得穿过后面的文字
    d.line(x, TOP + 44, x, 368 if x == AGENT else BOTTOM, dashed=True)


def step(y, a, b, title, ids, dashed=False):
    """从 a 到 b 的一次传递：线上写动作，线下写编号。"""
    left = min(a, b)
    d.text(left + 6, y - 27, abs(a - b) - 12, 22, title, size=15, bold=True, align="center")
    d.line(a, y, b, y, dashed=dashed, arrow="block")
    d.text(left + 6, y + 5, abs(a - b) - 12, 22, ids, size=15, align="center", color=d.t.muted)


step(215, WEB, BFF, "点击批准", "runId")
step(275, BFF, AGENT, "审批决定", "runId、callId")
step(335, AGENT, BFF, "tool.completed", "runId、callId", dashed=True)
step(405, BFF, GO, "派发 POST /v1/jobs", "归属、runId、traceId")
step(475, GO, BFF, "已接单", "再加上 jobId、executionId", dashed=True)
d.box(GO - 75, 520, 150, 62, "执行、重试", "attempt 1、2…", role="note")
step(630, BFF, GO, "每 0.2 秒查一次进度", "归属、runId")
step(690, GO, BFF, "状态、事件、ticketId", "每条事件带全部编号和 seq", dashed=True)
step(750, BFF, WEB, "详情和新事件", "接在审批记录后的 seq", dashed=True)

d.text(40, 805, 780, 48, "读图：runId 走完全程，用来找任务；traceId 在新建任务时定下，不经过 Agent Core，\n用来把 BFF 和 Go 的日志串起来。", size=15, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
