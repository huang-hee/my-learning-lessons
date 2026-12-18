"""配图：预算不足时整轮移除较早的历史，保留工具调用和它的全部结果。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。把 diagram-kit 的 scripts
目录加入 PYTHONPATH 后运行，在本目录生成同名 .drawio 和 .png。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=21, sub_size=17)

stem = Path(__file__).with_suffix("")
diagram = Diagram(
    "上下文按轮次裁剪", "输入预算不足时，从最老的已结束轮次开始移除", scheme="macaron"
)
columns = (156, 310, 464, 618)
width = 136

rows = (
    (
        "裁剪前",
        (
            ("系统约束", "每次必留", "lav"),
            ("旧轮次", "已经结束", "peach"),
            ("最近轮次", "已经结束", "mint"),
            ("当前轮", "每次必留", "lav"),
        ),
    ),
    (
        "裁剪后",
        (
            ("系统约束", "原样保留", "lav"),
            ("旧轮次", "整轮移除", "ext"),
            ("最近轮次", "完整保留", "mint"),
            ("当前轮", "原样保留", "lav"),
        ),
    ),
    (
        "最近轮次",
        (
            ("用户提问", "查询 A 和 B", "mint"),
            ("工具调用", "a 和 b", "mint"),
            ("工具结果", "先 b，后 a", "mint"),
            ("最后回复", "报价查完", "mint"),
        ),
    ),
)

for index, (label, cards) in enumerate(rows):
    y = 129 + 112 * index
    diagram.band(38, y, 730, 94, label, label_w=106)
    ids = [
        diagram.box(x, y + 12, width, 70, title, detail, role=role)
        for x, (title, detail, role) in zip(columns, cards, strict=True)
    ]
    if index == 2:
        for first, second in zip(ids, ids[1:], strict=False):
            diagram.edge(first, second, src="R", dst="L")

diagram.footer(38, 463, "调用和结果依靠 ID 配对，整轮一起留下。", w=730)

diagram.save(str(stem.with_suffix(".drawio")))
diagram.export(
    str(stem.with_suffix(".drawio")), str(stem.with_suffix(".png")), scale=diagram.scale_for(4000)
)
