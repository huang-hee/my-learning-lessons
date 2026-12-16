"""配图：目标写得慢时，背压怎样沿着 pipeline 一段段往回传，最后源不再被读。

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
NAME = os.path.join(HERE, "backpressure")

d = Diagram(
    "背压怎样一段段往回传",
    "目标写不动时，每一段的缓冲区依次攒到 highWaterMark，最后源不再被读",
    scheme="macaron",
)

X0, W, GAP, Y = 40, 200, 56, 130
names = [
    ("源", "日志文件 / 可读流", "peach"),
    ("toOutput", "切行、过滤、脱敏", "lav"),
    ("createGzip()", "压缩", "lav"),
    ("目标", "写得很慢", "apricot"),
]
boxes = []
for i, (title, sub, role) in enumerate(names):
    x = X0 + i * (W + GAP)
    boxes.append(d.box(x, Y, W, 70, title, sub, role=role))
for a, b in zip(boxes, boxes[1:]):
    d.edge(a, b, "数据", src="R", dst="L")

# 每段下面的缓冲区状态，按往回传的顺序编号
STEPS = [
    (3, "① write 迟迟不回调", "缓冲区攒到 highWaterMark，write() 返回 false"),
    (2, "② pipeline 等 drain", "不再从 gzip 读，gzip 的输出攒满"),
    (1, "③ gzip 不再收", "生成器停在 yield 上，不往下跑"),
    (0, "④ 源不再被读", "停在 highWaterMark，文件不再往内存里读"),
]
notes = {}
for index, title, sub in STEPS:
    x = X0 + index * (W + GAP)
    notes[index] = d.box(x, Y + 130, W, 92, title, sub, role="key" if index == 0 else "white", size=15)
    d.edge(boxes[index], notes[index], src="B", dst="T", dashed=True, arrow="none")
for a, b in [(3, 2), (2, 1), (1, 0)]:
    d.edge(notes[a], notes[b], "背压", src="L", dst="R", key=True)

d.sticky(
    X0,
    Y + 260,
    4 * W + 3 * GAP,
    58,
    "目标重新写得动时反过来：缓冲区降下去，drain 事件触发，上一段接着往下送，一直传回源。\n内存里最多积着各段 highWaterMark 加起来那么多数据，和文件多大无关。",
    role="note",
    size=14,
)
d.legend(X0, Y + 340, [("edge", "数据往下游走"), ("edge-key", "背压往上游传")])
d.footer(X0, Y + 372, "读图：上排从左往右是数据，下排从右往左按编号读，是目标慢下来之后各段依次停下的顺序。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
