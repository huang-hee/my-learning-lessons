"""配图：http.Server 的四个超时各管一次连接里的哪一段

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
NAME = os.path.join(HERE, "server-timeouts")

d = Diagram("四个超时各管一段", "横轴是一条连接上依次发生的事，长短不代表实际用时", scheme="macaron")
X = [150, 290, 400, 660, 800]  # 各段的边界
TOP, ROW = 116, 62
NAMES = [("收请求头", "lav"), ("收请求体", "lav"), ("处理函数写响应", "key"), ("等下一个请求", "ext")]
for (name, role), a, b in zip(NAMES, X, X[1:]):
    d.box(a + 2, TOP, b - a - 4, 48, name, role=role, size=15)
for x in X:
    d.line(x, TOP + 56, x, TOP + 5 * ROW + 60, color=d.t.border, width=1, dashed=True)

def row(i, name, a, b, note, role):
    y = TOP + 64 + i * ROW
    d.text(0, y, 140, 42, name, size=14, bold=True, align="right")
    d.box(a + 2, y, b - a - 4, 42, note, role=role, size=14, bold=False)

row(0, "ReadHeaderTimeout", X[0], X[1], "只管头", "mint")
row(1, "ReadTimeout", X[0], X[2], "头和体一起算", "mint")
row(2, "WriteTimeout", X[1], X[3], "从头收完算起，到点就写不出去", "bad")
row(3, "IdleTimeout", X[3], X[4], "空闲多久关掉", "mint")
y = TOP + 64 + 4 * ROW
d.text(0, y, 140, 42, "每次写之前延长", size=14, bold=True, align="right")
for i in range(4):
    d.box(X[2] + 2 + i * 65, y, 61, 42, "事件", role="apricot", size=14, bold=False)
d.footer(40, y + 60, "读图：流可以持续几分钟，超过 WriteTimeout 就被切断。换成给每个事件单独的写期限，流多长都行。", w=760)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
