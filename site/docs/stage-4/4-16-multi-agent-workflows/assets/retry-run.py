"""配图：失败、重启、不知道结果这三种情况，各自怎样变成下一次运行。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。把 diagram-kit 的 scripts
目录加入 PYTHONPATH 后运行，在本目录生成同名 .drawio 和 .png。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=25, subtitle_size=16, node_size=18, sub_size=15, edge_label_size=16)

stem = Path(__file__).resolve().with_suffix("")
d = Diagram(
    "重试是新的一次运行，带着做完的节点",
    "左列是失败的那次运行，右列是 retry 之后的运行。faq 读不出来，手册已经查完",
    scheme="macaron",
)

ROWS = [
    ("handbook", "completed", "mint", "completed", "mint", "带过去，不重做"),
    ("faq", "failed", "peach", "pending", "white", "从头再做"),
    ("write", "pending", "white", "pending", "white", "还没轮到"),
    ("publish", "pending", "white", "pending", "white", "还没轮到"),
]
d.box(40, 112, 300, 66, "run_1", "failed，已经是终态", role="peach", size=20)
d.box(560, 112, 300, 66, "run_2", "retry_of 是 run_1", role="lav", size=20)
for number, (name, old, old_role, new, new_role, note) in enumerate(ROWS):
    y = 212 + number * 96
    left = d.box(40, y, 300, 66, name, old, role=old_role)
    right = d.box(560, y, 300, 66, name, new, role=new_role)
    d.edge(left, right, note, src="R", dst="L", dashed=number != 0)

d.save(str(stem.with_suffix(".drawio")))
d.export(
    str(stem.with_suffix(".drawio")), str(stem.with_suffix(".png")), scale=d.scale_for(4000)
)
