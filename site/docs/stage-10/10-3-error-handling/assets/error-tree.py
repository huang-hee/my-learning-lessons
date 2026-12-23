"""配图：errors.Is 和 errors.As 沿着错误链（或错误树）往里找，各停在哪一层。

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
NAME = os.path.join(HERE, "error-tree")

d = Diagram("错误一层包一层，Is 和 As 往里找", "从最外层开始，对上了就停", scheme="macaron")

# 上半部分：一条链
d.group(40, 110, 700, 440, "一条链：ParseLimit 的错误又包了一层", label_size=16)
CX, CW, CH = 60, 330, 62
rows = [
    ("*fmt.wrapError", "检查参数：…", "lav"),
    ("*FieldError", 'Field = "limit"', "key"),
    ("*fmt.wrapError", '参数不合法："很多"，要写 …', "lav"),
    ("ErrInvalid", "参数不合法", "mint"),
]
chain = []
for i, (title, sub, role) in enumerate(rows):
    extra = {"sub_color": d.t.bg} if role == "key" else {}
    chain.append(d.box(CX, 150 + i * 104, CW, CH, title, sub, role=role, **extra))
for a, b in zip(chain, chain[1:]):
    d.edge(a, b, src="B", dst="T")
for i in range(3):
    d.text(CX + CW / 2 + 10, 150 + i * 104 + CH + 10, 80, 20, "Unwrap", size=14)

as_box = d.box(480, 254, 240, CH, "errors.As(err, &field)", "类型对上，取出 Field", role="peach", size=15)
is_box = d.box(480, 462, 240, CH, "errors.Is(err, ErrInvalid)", "就是同一个值", role="peach", size=15)
d.edge(as_box, chain[1], src="L", dst="R")
d.edge(is_box, chain[3], src="L", dst="R")

# 下半部分：一棵树
d.group(40, 570, 700, 330, "一棵树：SaveNote 写入、关闭都失败", label_size=16)
root = d.box(250, 610, 280, 56, "errors.Join 的结果", role="lav")
left = d.box(60, 716, 310, 56, "写入笔记：…", role="lav")
right = d.box(410, 716, 310, 56, "关闭笔记：…", role="lav")
l2 = d.box(60, 820, 310, 56, "写到一半断开了", role="mint")
r2 = d.box(410, 820, 310, 56, "磁盘空间不足", role="mint")
d.edge(root, left, src=(0.25, 1), dst="T")
d.edge(root, right, src=(0.75, 1), dst="T")
d.edge(left, l2, src="B", dst="T")
d.edge(right, r2, src="B", dst="T")

d.text(40, 916, 700, 24, "读图：树先走左边一枝到底，再走右边一枝。两个最里层的错误都能被 Is 认出来。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
