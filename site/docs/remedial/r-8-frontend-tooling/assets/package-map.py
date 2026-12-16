"""配图：使用方的一行 import，经过 package.json 的 exports，找到发布清单里的哪个文件。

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
NAME = os.path.join(HERE, "package-map")

d = Diagram(
    "使用方怎么找到包里的文件", "按包名导入时，exports 把路径对到发布清单里的文件", scheme="macaron"
)

COL = [(40, 290), (370, 290), (700, 290)]
TOP, H = 116, 430
d.group(COL[0][0], TOP, COL[0][1], H, "使用方写的")
d.group(COL[1][0], TOP, COL[1][1], H, "package.json 的 exports")
d.group(COL[2][0], TOP, COL[2][1], H, "发布清单（files: dist）")

W = 250
ROWS = [170, 270, 370]
uses = [
    ("按包名导入组件", "from '@mll/chat-ui'", "peach"),
    ("TypeScript 找类型", "同一行 import", "peach"),
    ("导入样式", "'@mll/chat-ui/styles.css'", "peach"),
]
keys = [
    ('"." 的 default', "./dist/index.js", "lav"),
    ('"." 的 types', "./dist/index.d.ts", "lav"),
    ('"./styles.css"', "./dist/styles.css", "lav"),
]
files = [
    ("dist/index.js", "再导入各组件的 .js", "mint"),
    ("dist/index.d.ts", "tsc 生成的类型声明", "mint"),
    ("dist/styles.css", "Vite 输出的样式入口", "mint"),
]
for y, a, b, c in zip(ROWS, uses, keys, files, strict=True):
    u = d.box(COL[0][0] + 20, y, W, 70, a[0], a[1], role=a[2])
    k = d.box(COL[1][0] + 20, y, W, 70, b[0], b[1], role=b[2])
    f = d.box(COL[2][0] + 20, y, W, 70, c[0], c[1], role=c[2])
    d.edge(u, k, src="R", dst="L")
    d.edge(k, f, src="R", dst="L")

# 不在清单里的东西
d.box(
    COL[2][0] + 20,
    466,
    W,
    62,
    "src/、测试、配置",
    "不在清单里，使用方拿不到",
    role="pending",
)
d.box(
    COL[0][0] + 20,
    466,
    W,
    62,
    "使用方自己装的 react",
    "peerDependencies 要求它提供",
    role="ext",
)
d.sticky(
    COL[1][0] + 20,
    466,
    W,
    62,
    "没列在 exports 里的路径\n一律不让导入",
    role="note",
    size=13,
)

d.legend(
    40,
    566,
    [
        ("peach", "使用方的写法"),
        ("lav", "exports 的一项"),
        ("mint", "清单里的文件"),
        ("pending", "不发布"),
        ("ext", "使用方提供"),
    ],
)
d.footer(40, 598, "读图：每一行从左往右读，一行 import 经过 exports 的一项，落到清单里的一个文件。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
