"""配图：产物是一个文件和每个模块一个文件时，使用方只导入 MessageBubble 的打包结果。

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
NAME = os.path.join(HERE, "tree-shaking")

d = Diagram(
    "没用到的组件为什么还在",
    "使用方只导入 MessageBubble：sideEffects 按文件生效，产物要先拆成每个模块一个文件",
    scheme="macaron",
)

L, R, GW, TOP, GH = 40, 540, 460, 116, 470
d.group(L, TOP, GW, GH, "第 3 步：产物是一个文件")
d.group(R, TOP, GW, GH, "第 4 步：每个模块一个文件 + sideEffects")

W = 300
# 左：单文件
lx = L + (GW - W) // 2
use_l = d.box(lx, 166, W, 60, "使用方", "import { MessageBubble }", role="peach")
one = d.box(lx, 266, W, 84, "dist/index.js", "function MessageBubble …\nmemo(function TypingIndicator …)", role="lav")
out_l = d.box(lx, 400, W, 72, "使用方的产物", "MessageBubble + memo(...) 的调用", role="bad")
d.edge(use_l, one, src="B", dst="T")
d.edge(one, out_l, "打包", src="B", dst="T")
d.sticky(lx, 500, W, 60, "memo(...) 可能有副作用，\n和用到的代码在一个文件里，只能留下", size=13)

# 右：拆开的文件
rx = R + (GW - W) // 2
use_r = d.box(rx, 166, W, 60, "使用方", "import { MessageBubble }", role="peach")
index = d.box(rx, 256, W, 52, "dist/index.js", "只做转发", role="lav")
SW = 200
bubble = d.box(R + 20, 340, SW, 60, "MessageBubble.js", "用到了", role="lav")
typing = d.box(R + GW - 20 - SW, 340, SW, 60, "TypingIndicator.js", "没用到", role="pending")
out_r = d.box(R + 20, 430, SW, 60, "使用方的产物", "只有 MessageBubble", role="ok")
d.edge(use_r, index, src="B", dst="T")
d.edge(index, bubble, src="B", dst="T")
d.edge(index, typing, src="B", dst="T", dashed=True)
d.edge(bubble, out_r, "打包", src="B", dst="T")
d.sticky(
    R + GW - 20 - SW,
    430,
    SW,
    60,
    "sideEffects：JS 没有副作用\n没用到的文件整个丢掉",
    size=13,
)

d.legend(
    40,
    610,
    [
        ("peach", "使用方的导入"),
        ("lav", "包里的文件"),
        ("pending", "被丢掉"),
        ("bad", "多余的代码留下了"),
        ("ok", "只剩用到的"),
    ],
)
d.footer(40, 642, "读图：左右两边使用方写的一样；右边产物拆开、又声明了 sideEffects，没用到的文件才能整个丢掉。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
