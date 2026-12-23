"""配图：next_line 的两种返回类型，编译器认为结果借自读取器还是借自原文。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=14, edge_label_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "reader-borrows")

d = Diagram("同一段代码，返回类型决定借自谁", "first 实际上总是指着原文，编译器只相信签名", scheme="macaron")

CELL_H = 44


def scene(y, title, blocked):
    """一幕：reader 读完第一行，rest 已经指到第二行，first 是读出来的第一行。"""
    d.group(40, y, 780, 236)
    d.text(60, y + 12, 740, 24, title, size=16, bold=True)
    lines = [
        d.box(470 + i * 110, y + 74, 110, CELL_H, line, role="mint", shape="square", bold=False)
        for i, line in enumerate(["travel/v1 ⏎", "travel/v2 ⏎", "finance/v2"])
    ]
    d.text(600, y + 122, 200, 20, "text 的内容，在堆上", size=14, color=d.t.muted, align="right")
    reader = d.box(60, y + 74, 170, CELL_H, "reader", role="peach", shape="square")
    d.text(60, y + 120, 190, 20, "rest 指向还没读的部分", size=14, color=d.t.muted)
    d.edge(reader, lines[1], "rest: &'a str", src="T", dst="T", points=[(145, y + 54), (635, y + 54)])
    first = d.box(60, y + 170, 170, CELL_H, "first", role="lav", shape="square")
    if blocked:
        d.edge(first, reader, "", src="L", dst="L", points=[(48, y + 192), (48, y + 96)], key=True)
        d.text(250, y + 160, 550, 62, "编译器认为 first 借自 reader：first 还在用，\nreader 就一直处于被可变借用的状态，\n第二次 next_line 报 E0499", size=15)
    else:
        d.edge(first, lines[0], src="R", dst="B", points=[(525, y + 192)], key=True)
        d.text(250, y + 198, 550, 30, "first 借自原文，和 reader 无关，可以接着读下一行", size=15)


scene(110, "fn next_line(&mut self) -> &str　省略规则关联到 self", True)
scene(366, "fn next_line(&mut self) -> &'a str　写明借自原文", False)

d.legend(40, 620, [("peach", "读取器"), ("lav", "返回的一行"), ("mint", "原文"), ("edge-key", "签名声明的借用")])
d.footer(40, 650, "读图：标注没有改变任何一个地址，改变的是编译器按谁来检查。", w=780)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
