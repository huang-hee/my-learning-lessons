"""配图：网络分片可能切在哪里，每一种由解析链路上的哪一环接住。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=15, band_size=16)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "chunk-cuts")

d = Diagram("分片切在哪里，由谁接住", "readEvents 从字节到事件的每一环各管一种切法", scheme="macaron")

X = 40
# 链路：字节 → 解码 → 按行切 → 逐行处理
stages = [
    ("响应体", "Uint8Array 分片", "ext"),
    ("TextDecoderStream", "字节 → 文字", "mint"),
    ("push(chunk)", "文字 → 行", "lav"),
    ("#processLine", "行 → 事件", "lav"),
]
SW, GAP = 160, 26
prev = None
for i, (title, sub, role) in enumerate(stages):
    cur = d.box(X + i * (SW + GAP), 112, SW, 64, title, sub, role=role, size=15)
    if prev is not None:
        d.edge(prev, cur, src="R", dst="L")
    prev = cur

FULL = 4 * SW + 3 * GAP
LABEL_W = 250
rows = [
    ("切在一个字的字节中间", "「你」是 E4 BD A0<br>切成 E4 BD | A0", "TextDecoderStream", "半个字留在解码器里，\n下一片到了拼成整字", "mint"),
    ("切在 \\r 和 \\n 之间", "…你好\\r | \\n\\n…", "push 里的 #afterCr", "\\r 已经当作换行，\n下一段开头的 \\n 跳过", "lav"),
    ("切在一行中间", "da | ta: 你好", "push 里的 #line", "split 后最后一段没有换行，\n留着等下一段接上", "lav"),
    ("流结束时还剩半个", "data: 没写完", "end()", "半行和半个事件都丢弃，\nlastEventId 不变", "apricot"),
]
y = 214
ROW_H = 112
for label, example, who, how, role in rows:
    # 分层带自带的说明字太小，例子另用大一号的字写
    d.band(X, y, FULL, ROW_H, "", label_w=LABEL_W)
    d.text(X + 10, y + 18, LABEL_W - 20, 26, label, size=16, bold=True, align="center")
    d.text(X + 10, y + 50, LABEL_W - 20, 46, example, size=14, color=d.t.muted, align="center", html=True)
    d.box(X + LABEL_W + 20, y + 14, FULL - LABEL_W - 34, ROW_H - 28, who, how, role=role)
    y += ROW_H + 14

d.legend(X, y + 6, [("mint", "解码器"), ("lav", "解析器按行切"), ("apricot", "流结束")])
d.footer(X, y + 36, "读图：左栏是切点的位置和例子，| 是切点；右边是接住它的那一环和做法。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
