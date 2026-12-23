"""配图：一次任务里消息历史逐步变长，每次请求都带上之前的全部消息。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。把 diagram-kit 的 scripts
目录加入 PYTHONPATH 后运行，在本目录生成同名 .drawio 和 .png。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=24, subtitle_size=16, node_size=17, sub_size=14)

stem = Path(__file__).resolve().with_suffix("")
diagram = Diagram(
    "消息历史怎样一步步变长",
    "每一行是一次请求。灰色是这次发出去的消息，彩色是收到回复后新加的消息",
    scheme="macaron",
)

MESSAGES = (
    ("system", "系统提示", "peach"),
    ("user", "问题", "peach"),
    ("assistant", "调用查天气", "lav"),
    ("tool", "22℃ 多云", "mint"),
    ("assistant", "调用算账", "lav"),
    ("tool", "0.30 元", "mint"),
    ("assistant", "最终答复", "apricot"),
)
ROWS = (
    ("第 1 次请求", 2, 4),
    ("第 2 次请求", 4, 6),
    ("第 3 次请求", 6, 7),
)

for index, (label, sent, total) in enumerate(ROWS):
    y = 128 + 104 * index
    diagram.band(40, y, 846, 86, label, label_w=112)
    for position, (role, content, color) in enumerate(MESSAGES[:total]):
        diagram.box(
            164 + 102 * position,
            y + 11,
            96,
            64,
            role,
            content,
            role="ext" if position < sent else color,
        )

diagram.footer(40, 452, "前面的消息一条都不改，只在后面加。调用和它的结果总是一起加进去。", w=846)
diagram.save(str(stem.with_suffix(".drawio")))
diagram.export(
    str(stem.with_suffix(".drawio")), str(stem.with_suffix(".png")), scale=diagram.scale_for(4000)
)
