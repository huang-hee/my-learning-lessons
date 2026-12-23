"""配图：一次请求里有哪几部分，按什么顺序排，各自什么时候变。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。把 diagram-kit 的 scripts
目录加入 PYTHONPATH 后运行，在本目录生成同名 .drawio 和 .png。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=25, subtitle_size=16, sub_size=15, edge_label_size=15)

stem = Path(__file__).resolve().with_suffix("")
d = Diagram(
    "一次请求里有什么",
    "从上到下就是发送的顺序，越不容易变的越靠前",
    scheme="macaron",
)

ROWS = (
    ("工具定义", "发版时才变", "不能压缩，只能少给几个工具", "lav"),
    ("系统提示", "发版时才变", "不能压缩", "lav"),
    ("摘要", "压缩时才变", "由更早的内容写成", "mint"),
    ("旧轮次", "只在末尾追加", "先清工具结果，再整轮删除", "apricot"),
    ("当前提问", "这一轮里不变", "必须保留", "lav"),
    ("当前轮的调用和结果", "每一步都追加", "最近几组留原文，旧的清掉", "apricot"),
    ("当前状态", "每次请求都重写", "必须保留，由程序从数据库读", "peach"),
)

d.text(60, 100, 260, 30, "哪一部分", size=16)
d.text(350, 100, 210, 30, "什么时候变", size=16)
d.text(590, 100, 320, 30, "放不下时怎么办", size=16)
for index, (name, changes, action, role) in enumerate(ROWS):
    y = 136 + 62 * index
    d.box(60, y, 260, 50, name, role=role, size=18)
    d.box(350, y, 210, 50, changes, role="white", bold=False, size=16)
    d.box(590, y, 320, 50, action, role="white", bold=False, size=16)

d.footer(60, 580, "某一处变了，从它往下的内容都不能再用提示缓存。", w=850)
d.save(str(stem.with_suffix(".drawio")))
d.export(
    str(stem.with_suffix(".drawio")), str(stem.with_suffix(".png")), scale=d.scale_for(4000)
)
