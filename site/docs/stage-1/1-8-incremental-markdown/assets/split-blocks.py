"""配图：StreamingMarkdown 把收到的文字切成已完成的块和尾部，各自怎么渲染。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=13, edge_label_size=13)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "split-blocks")

d = Diagram(
    "切块：已完成的块只渲染一次", "splitBlocks 把收到的文字分成两部分，各自走不同的路", scheme="macaron"
)

TOP = 120
d.group(40, TOP, 380, 470, "收到的文字（text）")
d.group(480, TOP, 520, 470, "渲染")

W = 330
blocks = [
    ("块 0", "## 列表\n- 第一项"),
    ("块 1", "```ts … 中间有空行 … ```\n围栏里的空行不切"),
    ("块 2", "1. 安装依赖 ⏎⏎ 2. 启动服务\n空行后是列表项，不切"),
]
ys = [170, 280, 390]
targets = []
for (title, sub), y in zip(blocks, ys, strict=True):
    src = d.box(65, y, W, 74, title, sub, role="mint", align="left")
    dst = d.box(520, y, 440, 74, "MarkdownBlock（memo）", "文字不变就跳过：只解析、渲染一次", role="lav")
    d.edge(src, dst, src="R", dst="L")
    targets.append(dst)

tail = d.box(65, 500, W, 66, "尾部（tail）", "| 命令 | 作  ← 还在生成", role="apricot", align="left")
close = d.box(520, 500, 200, 66, "closeOpenSyntax", "补全、暂缓", role="key")
last = d.box(760, 500, 200, 66, "MarkdownBlock", "每来一片都重新渲染", role="peach")
d.edge(tail, close, src="R", dst="L")
d.edge(close, last, src="R", dst="L")

bottom = d.panel(
    40,
    620,
    960,
    "在哪里切",
    [
        "只在代码围栏外的空行处切；要等空行后面那一行开了头，确认它开始了新块才切",
        "空行后面是缩进的行或列表项时不切：它可能接着上一个列表项，切开会变成两个列表",
        "拿不准就不切：少切一刀只是多解析一点，切错一刀会改变渲染结果",
    ],
)
d.legend(
    40,
    bottom + 24,
    [("mint", "已完成的块"), ("apricot", "正在生成的尾部"), ("key", "补全语法"), ("edge", "交给谁渲染")],
)
d.footer(40, bottom + 56, "读图：左边从上到下是收到的文字，按空行切开；右边是每一部分由哪个组件渲染、多久渲染一次。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
