"""配图：近似索引先交出候选，再套过滤条件，剩下的不够 LIMIT。数字来自 examples/index_lab.py。

运行前将 diagram-kit 的 scripts 目录加到 PYTHONPATH，需有 draw.io 桌面版。
在本文件旁生成同名 .drawio 和 .png。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=20, sub_size=18, title_size=28, subtitle_size=19)
name = Path(__file__).resolve().with_suffix("")
d = Diagram("要 10 行，只回来 4 行", "1 万行，kb-3 占一成。左右两边是同一条查询", scheme="macaron")

d.text(40, 104, 300, 28, "整张表一个 HNSW 索引", size=19, bold=True)
d.text(370, 104, 300, 28, "只含 kb-3 的部分索引", size=19, bold=True)
COLUMNS = (
    (
        40,
        (
            ("扫描索引", "从 1 万行里取 40 个候选", "lav"),
            ("套 kb_id = 'kb-3'", "候选里大约只有 4 个是", "peach"),
            ("LIMIT 10", "平均返回 4.0 行", "pending"),
        ),
    ),
    (
        370,
        (
            ("条件在建索引时就套好了", "索引里只有 1000 行", "peach"),
            ("扫描索引", "取 40 个候选，全是 kb-3", "lav"),
            ("LIMIT 10", "返回 10 行", "mint"),
        ),
    ),
)
for left, boxes in COLUMNS:
    previous = None
    for index, (title, sub, role) in enumerate(boxes):
        box = d.box(left, 148 + index * 132, 300, 84, title, sub, role=role)
        if previous:
            d.edge(previous, box, src="B", dst="T")
        previous = box

d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
