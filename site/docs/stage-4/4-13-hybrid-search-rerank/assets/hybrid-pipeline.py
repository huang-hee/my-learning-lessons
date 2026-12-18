"""配图：两路检索如何合并候选，以及重排能看到哪些片段。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=26, subtitle_size=16, node_size=20, sub_size=16)

base = Path(__file__).resolve().with_suffix("")
diagram = Diagram(
    "混合检索与重排", "同一个查询，先聚合候选，再比较候选正文", scheme="macaron"
)

query = diagram.box(174, 112, 272, 70, "查询", "哪种交通要交发票和行程单？", role="ext")
keyword = diagram.box(
    40, 226, 249, 80, "关键词候选", "rail → taxi → deadline", role="lav"
)
vector = diagram.box(
    331, 226, 249, 80, "向量候选", "rail → car-rental → taxi", role="lav"
)
fused = diagram.box(
    150, 351, 320, 80, "RRF 融合后取前 3 条", "rail → taxi → car-rental", role="key"
)
output = diagram.box(
    150, 476, 320, 80, "按查询和正文重排", "taxi → rail → car-rental", role="mint"
)

diagram.edge(query, keyword, src=(0.3, 1), dst="T", width=2)
diagram.edge(query, vector, src=(0.7, 1), dst="T", width=2)
diagram.edge(keyword, fused, src="B", dst=(0.26, 0), width=2)
diagram.edge(vector, fused, src="B", dst=(0.74, 0), width=2)
diagram.edge(fused, output, src="B", dst="T", width=2)
diagram.text(
    40, 576, 540, 30, "重排只接收融合留下的三个片段。", size=16, color=diagram.t.muted
)

diagram.save(str(base.with_suffix(".drawio")))
diagram.export(
    str(base.with_suffix(".drawio")),
    str(base.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
