"""审批结果与人工重放。将 diagram-kit 的 scripts 目录加入 PYTHONPATH 后运行。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=32, subtitle_size=22, node_size=27, sub_size=23, edge_label_size=22)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "外部审批已完成，怎么补送？",
    "上海住宿超标复核 · WO-1001 ↔ INC-123",
    scheme="macaron",
)

decision = diagram.box(
    40, 120, 440, 108, "企业侧已批准", "APPROVED → approved\n同步状态 pending", role="lav",
)
dead_letter = diagram.box(
    40, 260, 440, 106, "delivery-1 进入死信", "尝试 1、2、3 均失败\n保留三条失败回执", role="bad",
)

diagram.group(40, 410, 440, 318, "操作员发起人工重放", label_size=24)
replay = diagram.box(
    60, 464, 400, 86, "开启 delivery-2", "沿用 eventId · 从第 1 次尝试开始", role="apricot",
)
audit = diagram.box(
    60, 592, 400, 114, "追加审计记录", "操作者、requestId、traceId\n旧投递编号 → 新投递编号", role="soft",
)

synced = diagram.box(
    40, 770, 440, 130, "工作台已同步",
    "同步状态 synced\n重复收到同一 eventId 只应用一次", role="ok",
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
