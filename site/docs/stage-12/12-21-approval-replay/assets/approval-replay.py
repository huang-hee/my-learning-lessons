"""配图：审批结果与人工重放。运行前把环境变量 DIAGRAM_KIT_SCRIPTS 设为 drawio_kit.py 所在目录。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(title_size=32, subtitle_size=22, node_size=27, sub_size=23, edge_label_size=22)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "外部审批已完成，怎么补送？",
    "上海住宿超标复核 · WO-1001 ↔ INC-123",
    scheme="macaron",
)

decision = diagram.box(
    40, 120, 440, 108, "企业侧已批准", "APPROVED → approved\n工作台：待同步", role="lav",
)
dead_letter = diagram.box(
    40, 260, 440, 106, "第 1 轮进入死信", "第 1、2、3 次都失败\n三条失败记录都留着", role="bad",
)

diagram.group(40, 410, 440, 318, "操作员发起人工重放", label_size=24)
replay = diagram.box(
    60, 464, 400, 86, "开启第 2 轮", "沿用 eventId · 从第 1 次开始", role="apricot",
)
audit = diagram.box(
    60, 592, 400, 114, "同一个事务里写审计", "操作者、requestId\n第 1 轮 → 第 2 轮", role="soft",
)

synced = diagram.box(
    40, 770, 440, 130, "工作台已同步",
    "工作台：已批准\n重复收到同一 eventId 只应用一次", role="ok",
)

diagram.edge(decision, dead_letter, src="B", dst="T")
diagram.edge(dead_letter, replay, src=(0.85, 1), dst=(0.885, 0))
diagram.edge(replay, audit, src="B", dst="T")
diagram.edge(audit, synced, "下游恢复", src="B", dst="T")

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4200),
)
