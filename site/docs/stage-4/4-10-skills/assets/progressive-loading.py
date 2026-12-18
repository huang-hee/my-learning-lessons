"""配图：发现候选、激活 Skill、按需读取资料。

将 diagram-kit 的 scripts 目录加入 PYTHONPATH，再运行本脚本。
同目录生成可编辑的 .drawio 和预览用的 .png。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=19, sub_size=15)
base = Path(__file__).resolve().with_name("progressive-loading")
diagram = Diagram(
    "目录、正文、资料分三次加载",
    "以差旅知识库答疑为例，沿箭头查看每阶段加载的内容",
    scheme="macaron",
)

rows = [
    ("发现候选", "所有可用项", "候选名称和描述", "根据 description 判断任务是否适用。", "lav"),
    ("激活 Skill", "选中一项", "差旅答疑操作说明", "资料不足时，先向用户确认条件。", "mint"),
    ("读取资料", "按当前需要", "海州餐补条款", "只读取 references/travel-policy.md。", "peach"),
]

nodes = []
for index, (label, detail, name, description, role) in enumerate(rows):
    y = 120 + index * 160
    diagram.band(40, y, 600, 100, label, detail, label_w=150)
    nodes.append(diagram.box(210, y + 10, 380, 80, name, description, role=role))

diagram.edge(nodes[0], nodes[1], "选中后", src="B", dst="T")
diagram.edge(nodes[1], nodes[2], "查条款时", src="B", dst="T")
diagram.footer(40, 560, "读图：未选中时停在第一层；具备查询条件后才读取资料。", w=600)
diagram.save(str(base.with_suffix(".drawio")))
diagram.export(
    str(base.with_suffix(".drawio")),
    str(base.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
