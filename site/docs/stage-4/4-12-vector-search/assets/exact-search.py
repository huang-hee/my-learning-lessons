"""配图：同一查询向量对全部片段打分，排序后取前 3 条。

运行前将 diagram-kit 的 scripts 目录加到 PYTHONPATH，需有 draw.io 桌面版。
在本文件旁生成同名 .drawio 和 .png。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=23, sub_size=19, title_size=30, subtitle_size=20)
name = Path(__file__).resolve().with_suffix("")
diagram = Diagram("精确向量检索", "先给全部候选打分，再决定谁进前 3 条", scheme="macaron")

query = diagram.box(40, 120, 275, 95, "查询向量", "(1, 0)", role="peach")
passages = diagram.box(365, 120, 275, 95, "全部片段", "5 条，各有 ID 和向量", role="lav")
scores = diagram.box(
    40,
    280,
    600,
    100,
    "逐条计算余弦相似度",
    "a 0.6　 b 0.8　 c 1.0　 d 1.0　 e 0.0",
    role="mint",
)
order = diagram.box(
    40,
    440,
    600,
    100,
    "排序",
    "分数高的在前，同分时 ID 小的在前",
    role="lav",
)
top = diagram.box(
    40,
    600,
    600,
    100,
    "取前 3 条",
    "c-train　 d-rail　 b-hotel",
    role="peach",
)
diagram.edge(query, scores, src="B", dst=(0.2291667, 0))
diagram.edge(passages, scores, src="B", dst=(0.7708333, 0))
diagram.edge(scores, order, src="B", dst="T")
diagram.edge(order, top, src="B", dst="T")

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=diagram.scale_for(4000)
)
