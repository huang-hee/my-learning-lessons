"""配图：截止时间逐层收紧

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
NAME = os.path.join(HERE, "deadline-budget")

d = Diagram("下级的截止时间只会更早", "对应 budget 示例，横轴是请求开始后的毫秒数", scheme="macaron")
X0, SCALE = 150, 1.5  # 1 毫秒 = 1.5 像素
at = lambda ms: X0 + ms * SCALE
TOP, ROW = 150, 74

for ms in (0, 100, 200, 250, 300):
    d.line(at(ms), TOP - 14, at(ms), TOP + 4 * ROW - 14, color=d.t.border, width=1, dashed=True)
    d.text(at(ms) - 30, TOP - 40, 60, 20, str(ms), size=14, align="center", color=d.t.muted)

def row(i, name, note):
    d.text(30, TOP + i * ROW, 110, 44, name, size=16, bold=True, align="right")
    if note:
        d.text(at(300) + 16, TOP + i * ROW, 200, 44, note, size=14)

def bar(i, start, end, title, role, **kw):
    d.box(at(start), TOP + i * ROW, (end - start) * SCALE, 44, title, role=role, size=15, **kw)

row(0, "request", "")
bar(0, 0, 300, "整个请求：WithTimeout(300ms)", "lav")
row(1, "source", "")
bar(1, 100, 300, "实际：到 300 为止", "mint")
bar(1, 300, 420, "写的是 1s", "pending")
row(2, "search", "到 250 为止，留 50")
bar(2, 100, 250, "WithDeadline(250)", "mint")
row(3, "拼答案", "request 还没到期，来得及用")
bar(3, 250, 300, "50", "apricot")

d.line(at(300), TOP - 14, at(300), TOP + 4 * ROW - 14, color=d.t.stroke("bad"), width=2.5)
d.legend(40, TOP + 4 * ROW + 6, [("lav", "请求总时限"), ("mint", "这一步实际能用的"), ("apricot", "留出来的"), ("pending", "写了但用不上的")])
d.footer(40, TOP + 4 * ROW + 38, "读图：红线是 request 的截止时间。source 写了 1 秒，也越不过这条线。", w=740)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
