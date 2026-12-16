"""配图：lines() 的管道里，数据从左往右流，背压和取消从右往左传。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=14, edge_label_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "pipe-backpressure")

d = Diagram(
    "lines() 的管道",
    "body.pipeThrough(new TextDecoderStream()).pipeThrough(splitLines())",
    scheme="macaron",
)

Y, W, H, GAP = 170, 220, 110, 60
xs = [40 + i * (W + GAP) for i in range(4)]
src = d.box(xs[0], Y, W, H, "body", "字节流\nReadableStream", role="ext")
dec = d.box(xs[1], Y, W, H, "TextDecoderStream", "字节 → 文字\n半个汉字留到下一片", role="lav")
spl = d.box(xs[2], Y, W, H, "splitLines()", "文字 → 一行一行\n半行留到下一片", role="peach")
out = d.box(xs[3], Y, W, H, "下游 reader", "reader.read()\n或 for await", role="mint")

# 每一级之间有一个小队列
for i in range(3):
    qx = xs[i] + W + 6
    for k in range(2):
        d.box(qx + k * 24, Y + H / 2 - 12, 20, 24, "", role="soft", size=10)

# 数据：从左往右
d.text(40, Y - 50, 600, 26, "数据：下游每读一次，上游才被拉取一次（pull）", size=16, bold=True, color=d.t.font("lav"))
for a, b in ((src, dec), (dec, spl), (spl, out)):
    d.edge(a, b, src="RT", dst="LT")

# 背压：从右往左
BY = Y + H + 70
d.text(40, BY - 34, 900, 26, "背压：队列满了（desiredSize ≤ 0），上一级就不再被拉取", size=16, bold=True, color=d.t.font("peach"))
d.line(xs[3] + W / 2, Y + H, xs[3] + W / 2, BY + 20, width=2)
d.line(xs[3] + W / 2, BY + 20, xs[0] + W / 2, BY + 20, width=2, arrow="block")
for label, x in (("不读了", xs[3]), ("队列满了", xs[2]), ("队列满了", xs[1]), ("不再 pull", xs[0])):
    d.text(x + W / 2 - 60, BY + 26, 120, 24, label, size=15, align="center")

# 取消：从右往左
CY = BY + 100
d.text(40, CY - 34, 900, 26, "取消：reader.cancel(reason) 一路传到最上游，原因不变", size=16, bold=True, color=d.t.font("bad"))
d.line(xs[3] + W / 2, CY + 10, xs[0] + W / 2, CY + 10, width=2, dashed=True, arrow="block", color=d.t.font("bad"))
d.text(xs[3] + W / 2 - 80, CY + 16, 160, 24, "cancel('不看了')", size=15, align="center")
d.text(xs[0] + W / 2 - 80, CY + 16, 160, 24, "cancel('不看了')", size=15, align="center")

d.text(
    40,
    CY + 70,
    1100,
    48,
    "读图：pipeThrough 把三段接成一条管道，背压和取消都由它自动往上传；自己写循环把上游读完再 enqueue，这两条线就断了。",
    size=15,
    color=d.t.muted,
    valign="top",
)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
