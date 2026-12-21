"""版本发布、回退与运行快照。将 diagram-kit 的 scripts 目录加入 PYTHONPATH 后运行。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=34, subtitle_size=23, node_size=26, sub_size=23, edge_width=2)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "一次运行用哪份 Agent 配置？",
    "以差旅核对助手的发布和回退为例",
    scheme="macaron",
)

diagram.group(40, 120, 520, 160, "晴川商旅 / 差旅复核 / 差旅核对助手", label_size=24)
draft = diagram.box(60, 170, 205, 90, "项目草稿", "指令和工具可编辑", role="lav")
version = diagram.box(335, 170, 205, 90, "已发布版本", "发布时冻结配置", role="mint")
diagram.edge(draft, version, src="R", dst="L")

diagram.group(40, 306, 520, 594, "发布和回退决定下一次运行用哪版", label_size=25)
history = [
    ("发布 v1", "生效版本指向 v1", "运行 1 · v1", "当次指令\n计算器"),
    ("草稿发布为 v2", "生效版本指向 v2", "运行 2 · v2", "当次指令\n计算器、保存笔记"),
    ("回退到已有的 v1", "生效版本指回 v1", "运行 3 · v1", "当次指令\n计算器"),
]
active_nodes = []
for index, (action, pointer, run, snapshot) in enumerate(history):
    y = 366 + index * 186
    active = diagram.box(60, y, 225, 132, action, pointer, role="key")
    recorded = diagram.box(335, y, 205, 132, run, snapshot, role="mint")
    diagram.edge(active, recorded, src="R", dst="L")
    active_nodes.append(active)
for source, target in zip(active_nodes, active_nodes[1:]):
    diagram.edge(source, target, src="B", dst="T")

diagram.box(
    40, 924, 520, 108, "回退只改变生效版本",
    "草稿、v1 / v2 及已有运行快照都保留", role="note",
)

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4200),
)
