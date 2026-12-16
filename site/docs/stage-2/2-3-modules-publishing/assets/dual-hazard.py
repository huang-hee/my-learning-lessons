"""配图：双包隐患。左边 import 和 require 各落到一份构建，进程里有两个 RetryError 类、两份统计；
右边用 module-sync 让两边落到同一个文件，只有一份。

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
NAME = os.path.join(HERE, "dual-hazard")

d = Diagram(
    "双包隐患：同一个包在进程里有两份",
    "import 和 require 落到不同的文件，各自执行一遍，各有一份类和状态",
    scheme="macaron",
)

TOP, H = 112, 440
PANELS = [(40, 470, "① import → index.js，require → index.cjs"), (530, 470, "② module-sync → index.js，default → index.cjs")]
for x, w, label in PANELS:
    d.group(x, TOP, w, H, label, label_size=15)


def callers(x):
    a = d.box(x + 20, TOP + 52, 200, 62, "应用代码", "import { retry } …", role="peach")
    b = d.box(x + 250, TOP + 52, 200, 62, "某个依赖", "require('@mll/retry')", role="peach")
    return a, b


# 左：两份
a, b = callers(40)
esm = d.box(60, TOP + 200, 200, 96, "dist/index.js", "RetryError（类 A）\n统计 calls: 0", role="lav")
cjs = d.box(290, TOP + 200, 200, 96, "dist/index.cjs", "RetryError（类 B）\n统计 calls: 1", role="apricot")
d.edge(a, esm, "import", src="B", dst="T")
d.edge(b, cjs, "require", src="B", dst="T")
d.box(
    60,
    TOP + 330,
    430,
    86,
    "require 那份抛出的 RetryError",
    "instanceof import 拿到的 RetryError → false\n统计各记各的，单例变成两个",
    role="bad",
)

# 右：一份
a2, b2 = callers(530)
one = d.box(600, TOP + 200, 330, 96, "dist/index.js", "RetryError（只有一个类）\n统计 calls: 1", role="lav")
# 入口点对准上面两张卡片的中线，连线是两条竖线
d.edge(a2, one, "import", src="B", dst=(50 / 330, 0))
d.edge(b2, one, "require", src="B", dst=(280 / 330, 0))
d.box(
    550,
    TOP + 330,
    430,
    86,
    "两边拿到的是同一个模块",
    "instanceof → true，统计只有一份\n关掉 require(esm) 时两边一起退到 index.cjs",
    role="ok",
)

d.legend(
    40,
    TOP + H + 20,
    [("peach", "加载这个包的代码"), ("lav", "ESM 构建"), ("apricot", "CommonJS 构建　")],
)
d.footer(40, TOP + H + 52, "读图：箭头是一次加载；同一个文件只执行一次，不同的文件各执行一次，各有一份顶层变量。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
