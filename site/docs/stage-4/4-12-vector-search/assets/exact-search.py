"""配图：离线把片段变成向量，提问时先筛知识库，再打分、排序、取前 3 条。

运行前将 diagram-kit 的 scripts 目录加到 PYTHONPATH，需有 draw.io 桌面版。
在本文件旁生成同名 .drawio 和 .png。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=21, sub_size=18, title_size=28, subtitle_size=19, edge_label_size=18)
name = Path(__file__).resolve().with_suffix("")
d = Diagram("从一句话到前 3 条", "同一个嵌入模型处理两边；先筛选，再打分", scheme="macaron")

d.text(40, 104, 320, 28, "提问之前，算一次存起来", size=19, bold=True)
d.text(400, 104, 260, 28, "每次提问", size=19, bold=True)
chunks = d.box(40, 144, 290, 84, "制度片段", "61 条文字", role="lav")
question = d.box(400, 144, 260, 84, "问题", "动车能坐哪种位子？", role="peach")
model = d.box(40, 276, 620, 78, "嵌入模型", "每段文字变成 512 个数", role="soft")
stored = d.box(40, 402, 290, 84, "存好的向量", "61 条，每条 512 维", role="lav")
query = d.box(400, 402, 260, 84, "查询向量", "512 维", role="peach")
keep = d.box(40, 534, 290, 84, "筛选", "travel 库，正在使用：46 条", role="mint")
score = d.box(
    40, 666, 620, 78, "逐条算余弦相似度，排序", "分数高的在前，同分时片段 ID 小的在前", role="mint"
)
top = d.box(40, 792, 620, 78, "取前 3 条", "高铁席别 0.423　租车 0.400　网约车 0.399", role="peach")
d.edge(chunks, model, src="B", dst=(145 / 620, 0))
d.edge(question, model, src="B", dst=(490 / 620, 0))
d.edge(model, stored, src=(145 / 620, 1), dst="T")
d.edge(model, query, src=(490 / 620, 1), dst="T")
d.edge(stored, keep, src="B", dst="T")
d.edge(keep, score, src="B", dst=(145 / 620, 0))
d.edge(query, score, src="B", dst=(490 / 620, 0))
d.edge(score, top, src="B", dst="T")

d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
