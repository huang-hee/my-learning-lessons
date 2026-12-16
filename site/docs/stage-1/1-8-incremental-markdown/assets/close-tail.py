"""配图：closeOpenSyntax 对尾部做的三类处理：补全行内语法、暂缓块级标记、补上代码围栏。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=15, sub_size=13, edge_label_size=13)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "close-tail")

d = Diagram(
    "尾部怎么处理：补全、暂缓、补围栏",
    "同一段半截文字，直接渲染和交给 closeOpenSyntax 之后看到的东西",
    scheme="macaron",
)

# 列标题
COLS = [(200, 230, "尾部原文"), (480, 230, "直接渲染看到"), (760, 250, "closeOpenSyntax 之后")]
for x, w, label in COLS:
    d.text(x, 112, w, 24, label, size=14, bold=True, align="center")

ROWS = [
    ("补全", [
        ("运行 `pnpm", "运行 `pnpm", "运行 pnpm（代码样式）"),
        ("先读**判题", "先读**判题", "先读判题（加粗）"),
        ("详见[文档](https://re", "详见[文档](https://re\n半截地址成了链接", "详见文档\n地址写完才变成链接"),
    ]),
    ("暂缓", [
        ("步骤：⏎-", "步骤：（二级标题）", "步骤：\n「-」先不显示"),
        ("1. 安装⏎2", "安装 2（并进上一项）", "1. 安装\n「2」先不显示"),
        ("| 命令 | 作用 |⏎| --", "| 命令 | 作用 || --", "（整段先不显示）\n等分隔行写完"),
    ]),
    ("补围栏", [
        ("```py⏎x ** 2⏎``", "代码块末尾多出 ``", "去掉半截围栏，补上 ```\n代码里的 ** 不动"),
    ]),
]

y = 148
H = 62
for band, rows in ROWS:
    band_h = len(rows) * (H + 12) + 12
    d.band(40, y, 980, band_h, band, label_w=130)
    ry = y + 12
    for raw, before, after in rows:
        d.box(COLS[0][0], ry, COLS[0][1], H, raw, role="white", bold=False)
        d.box(COLS[1][0], ry, COLS[1][1], H, before, role="bad", bold=False)
        d.box(COLS[2][0], ry, COLS[2][1], H, after, role="mint", bold=False)
        ry += H + 12
    y += band_h + 14

bottom = d.panel(
    40,
    y + 6,
    980,
    "规则",
    [
        "补全：只看最后一行。先找没闭合的行内代码，代码里的 ** 和 [ 不算标记；开头的标记后面还没有字时，先不显示它",
        "暂缓：最后半行只有标记（- 1. | `` ---）时先不显示；表头要等到分隔行写完才显示",
        "补围栏：尾部停在没闭合的代码围栏里时，不做行内补全，只补上结束围栏",
    ],
)
d.legend(40, bottom + 24, [("white", "收到的半截文字"), ("bad", "会闪的显示"), ("mint", "处理后的显示")])
d.footer(40, bottom + 56, "读图：每行是同一段半截文字，从左到右依次是原文、直接渲染的样子、处理后再渲染的样子；⏎ 表示换行。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
