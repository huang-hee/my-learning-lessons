"""配图：嵌入模型分开读两段文字，重排模型一起读。

运行前将 diagram-kit 的 scripts 目录加到 PYTHONPATH，需有 draw.io 桌面版。
在本文件旁生成同名 .drawio 和 .png。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=20, sub_size=18, title_size=28, subtitle_size=19)
name = Path(__file__).resolve().with_suffix("")
d = Diagram("分开读，还是一起读", "左边快，右边准", scheme="macaron")

d.text(40, 106, 300, 28, "嵌入模型", size=20, bold=True)
d.text(380, 106, 300, 28, "重排模型", size=20, bold=True)
left_question = d.box(40, 148, 140, 62, "问题", role="peach")
left_chunk = d.box(200, 148, 140, 62, "片段", role="lav")
left_first = d.box(40, 262, 140, 62, "模型", role="soft")
left_second = d.box(200, 262, 140, 62, "模型", role="soft")
vector_first = d.box(40, 376, 140, 62, "512 个数", role="peach")
vector_second = d.box(200, 376, 140, 62, "512 个数", role="lav")
cosine = d.box(40, 490, 300, 62, "余弦相似度", role="mint")
d.edge(left_question, left_first, src="B", dst="T")
d.edge(left_chunk, left_second, src="B", dst="T")
d.edge(left_first, vector_first, src="B", dst="T")
d.edge(left_second, vector_second, src="B", dst="T")
d.edge(vector_first, cosine, src="B", dst=(70 / 300, 0))
d.edge(vector_second, cosine, src="B", dst=(230 / 300, 0))

right_question = d.box(380, 148, 140, 62, "问题", role="peach")
right_chunk = d.box(540, 148, 140, 62, "片段", role="lav")
right_model = d.box(380, 262, 300, 176, "模型", "两段接在一起，互相对照着读", role="soft")
score = d.box(380, 490, 300, 62, "一个分数", role="mint")
d.edge(right_question, right_model, src="B", dst=(70 / 300, 0))
d.edge(right_chunk, right_model, src="B", dst=(230 / 300, 0))
d.edge(right_model, score, src="B", dst="T")

d.box(40, 584, 300, 84, "片段的向量提前算好", "提问时只算问题这一条", role="note")
d.box(380, 584, 300, 84, "什么都不能提前算", "20 条片段就要算 20 次", role="note")

d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
