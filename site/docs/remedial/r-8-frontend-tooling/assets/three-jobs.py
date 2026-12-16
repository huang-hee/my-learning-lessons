"""配图：转译、类型检查、打包、Lint 各自做什么。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=13, edge_label_size=13, band_size=16)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "three-jobs")

d = Diagram("四件事，四种工具", "同一份代码，每种工具看的范围不同，拦下的问题也不同", scheme="macaron")

X, W, LABEL_W = 40, 980, 170
COLS = [(X + LABEL_W + 20, 250), (X + LABEL_W + 290, 250), (X + LABEL_W + 560, 250)]
HEADS = ["一次看多少", "产出什么", "拦得下什么"]
for (cx, cw), head in zip(COLS, HEADS, strict=True):
    d.text(cx, 104, cw, 24, head, size=15, bold=True, align="center")

rows = [
    (
        "转译",
        "Vite 里的 Oxc",
        "lav",
        [
            ("一个文件", "不读它导入的文件"),
            ("去掉类型的 JS", "label('robot') 原样保留"),
            ("语法错误", "类型对不对不管"),
        ],
    ),
    (
        "类型检查",
        "tsc",
        "key",
        [
            ("整个项目", "读进所有相关文件"),
            ("不出 JS", "发包时顺带出 .d.ts"),
            ("类型错误", "如 TS2345 参数类型不对"),
        ],
    ),
    (
        "打包",
        "Vite 里的 Rolldown",
        "mint",
        [
            ("从入口出发的依赖图", "顺着 import 一路找下去"),
            ("合并后的少数文件", "外置的依赖留成 import"),
            ("导入找不到", "没用到的代码被摇掉"),
        ],
    ),
    (
        "Lint",
        "ESLint",
        "apricot",
        [
            ("一个文件", "类型规则借用 tsc 的信息"),
            ("不出文件", "只报告"),
            ("写法问题", "Hook 写在条件里、Promise 没处理"),
        ],
    ),
]
Y0, H, GAP = 136, 96, 16
for i, (label, sub, role, cells) in enumerate(rows):
    y = Y0 + i * (H + GAP)
    d.band(X, y, W, H, label, sub, label_w=LABEL_W)
    for (cx, cw), (title, detail) in zip(COLS, cells, strict=True):
        d.box(cx, y + 14, cw, H - 28, title, detail, role=role if role != "key" else "white")

bottom = Y0 + len(rows) * (H + GAP)
d.legend(X, bottom + 8, [("white", "白底：只有这一步检查类型")])
d.footer(
    X,
    bottom + 40,
    "读图：vite build 只做转译和打包，类型错误照样构建成功；所以 tsc 和 ESLint 要单独运行。",
)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
