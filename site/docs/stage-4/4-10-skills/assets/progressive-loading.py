"""配图：三层内容各在什么时候、以什么形式进入一次请求。

将 diagram-kit 的 scripts 目录加入 PYTHONPATH，再运行本脚本。
同目录生成可编辑的 .drawio 和预览用的 .png。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=17, sub_size=14)
base = Path(__file__).resolve().with_name("progressive-loading")
diagram = Diagram(
    "三层内容，分三次进入请求",
    "左边是从磁盘读出来的，右边是它放进请求的位置",
    scheme="macaron",
)

rows = [
    ("候选目录", "对话开始时", "全部 Skill 的名称和描述", "只读头部", "工具定义", "每次请求都带", "lav"),
    ("操作说明", "选中之后", "这一份的正文", "SKILL.md 头部之后", "一条消息", "工具结果或用户消息", "mint"),
    ("参考资料", "正文要求时", "这一份文件", "references/ 里的一份", "一条消息", "工具结果", "peach"),
]

nodes = []
for index, (label, when, name, detail, place, note, role) in enumerate(rows):
    y = 120 + index * 150
    diagram.band(40, y, 700, 94, label, when, label_w=130)
    left = diagram.box(190, y + 12, 250, 70, name, detail, role=role)
    right = diagram.box(520, y + 12, 200, 70, place, note, role="white")
    diagram.edge(left, right, src="R", dst="L")
    nodes.append(left)

diagram.edge(nodes[0], nodes[1], "选中一份", src="B", dst="T")
diagram.edge(nodes[1], nodes[2], "正文提到这份资料", src="B", dst="T")
diagram.footer(40, 540, "读图：从上往下，用到了才走到下一层。没有选中任何一份时，停在第一层。", w=700)
diagram.save(str(base.with_suffix(".drawio")))
diagram.export(
    str(base.with_suffix(".drawio")),
    str(base.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
