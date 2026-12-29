"""配图：同一条事件的三种外形，由谁转换、送到哪里。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=14, edge_label_size=14, band_size=16, panel_size=15, subtitle_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "event-shapes")

d = Diagram("同一条事件的三种外形", "Agent Core 只发一种，BFF 和实时网关各自转换", scheme="macaron")

core = d.box(260, 104, 280, 60, "Agent Core", "SSE 事件流", role="peach")
core_f = d.box(260, 172, 280, 72, "seq　run_id　type\nat　data", "", role="note")

bff = d.box(28, 316, 356, 60, "BFF", "decodeEvent", role="apricot")
gw = d.box(416, 316, 356, 60, "实时网关", "toTopicEvent", role="mint")
d.edge(core_f, bff, src=(0.2, 1), dst=(0.809, 0))
d.edge(core_f, gw, src=(0.8, 1), dst=(0.191, 0))

ROWS = [
    ("version", "固定写 1", True),
    ("eventId", "run_id + 冒号 + seq", True),
    ("requestId、tenantId", "BFF 自己记着的", True),
    ("eventType", "type", False),
    ("occurredAt", "at，统一成 UTC", False),
    ("runId", "run_id", False),
    ("seq、data", "原样", False),
]
FRAME = [
    ("type", "固定写 event", True),
    ("id", "订阅的编号", True),
    ("event", "type", False),
    ("seq、at、data", "原样", False),
]


def table(x, y, rows):
    for i, (name, source, added) in enumerate(rows):
        d.box(x, y + i * 42, 174, 36, name, "", role="lav" if added else "ext", size=14)
        d.text(x + 184, y + i * 42 + 6, 176, 24, source, size=14)


d.text(28, 388, 356, 24, "公共信封", size=16, bold=True)
table(28, 420, ROWS)
d.text(416, 388, 356, 24, "实时帧", size=16, bold=True)
table(416, 420, FRAME)

d.text(416, 612, 356, 72, "信封：GET /v1/runs/{id}/events 查历史\n实时帧：WebSocket 推给正在看的人", size=14)
d.legend(28, 736, [("lav", "转换时加上的"), ("ext", "从 Core 的事件换过来的")])

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
