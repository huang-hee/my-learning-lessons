"""配图：一道题经过两路检索、融合、重排，正确片段从第 4 名到第 1 名。数据来自 demo.py 第 1 幕。

运行前将 diagram-kit 的 scripts 目录加到 PYTHONPATH，需有 draw.io 桌面版。
在本文件旁生成同名 .drawio 和 .png。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=21, sub_size=18, title_size=28, subtitle_size=19)
name = Path(__file__).resolve().with_suffix("")
d = Diagram("正确的那条是怎样排到第 1 的", "绿色是能回答问题的「差旅预支」", scheme="macaron")


def ranking(left: int, top: int, width: int, title: str, rows: tuple[str, ...]) -> str:
    """一张榜：标题下面一行一条，返回外框的 ID。"""
    height = 50 + len(rows) * 44
    frame = d.group(left, top, width, height, title, label_size=19)
    for index, row in enumerate(rows):
        role = "mint" if "差旅预支" in row else "white"
        d.box(left + 14, top + 42 + index * 44, width - 28, 36, row, role=role, size=18, bold=False)
    return frame


question = d.box(40, 110, 640, 62, "出门前能不能先领一笔钱？", role="peach")
keyword = ranking(40, 222, 300, "关键词：共同的词", ("1　预支核销", "2　发票抬头"))
vector = ranking(380, 222, 300, "向量：意思相近", ("1　出差申请", "2　差旅预支", "3　市内交通补助"))
fused = ranking(
    40,
    456,
    640,
    "融合：按名次相加",
    ("1　预支核销", "2　出差申请", "3　发票抬头", "4　差旅预支", "…　一共 21 条"),
)
ranked = ranking(
    40, 778, 640, "重排：前 20 条连同问题一起读", ("1　差旅预支", "2　预支核销", "3　突发疾病")
)
d.edge(question, keyword, src=(150 / 640, 1), dst="T")
d.edge(question, vector, src=(490 / 640, 1), dst="T")
d.edge(keyword, fused, src="B", dst=(150 / 640, 0))
d.edge(vector, fused, src="B", dst=(490 / 640, 0))
d.edge(fused, ranked, src="B", dst="T")

d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
