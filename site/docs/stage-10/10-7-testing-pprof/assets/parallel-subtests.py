"""配图：外层测试函数和三个并行子测试在时间上怎样排。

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
NAME = os.path.join(HERE, "parallel-subtests")

d = Diagram("t.Parallel 让子测试先停下，等外层函数返回再一起跑", "examples/parallel：三个子测试各睡 300ms", scheme="macaron")

X0, W = 180, 560
rows = [("TestParallel", 130), ("a", 200), ("b", 270), ("c", 340)]
for name, y in rows:
    d.text(40, y, 130, 44, name, size=17, bold=True)

d.box(X0, 130, 170, 44, "登记 a、b、c", role="peach")
d.box(X0 + 390, 130, 170, 44, "Cleanup，结束", role="peach", dashed=True)
for name, y in rows[1:]:
    d.box(X0, y, 170, 44, "暂停 PAUSE", role="lav", dashed=True)
    d.box(X0 + 190, y, 190, 44, "继续 CONT，300ms", role="key")

d.line(X0 + 180, 116, X0 + 180, 400, dashed=True)
d.text(X0 + 60, 402, 240, 26, "外层函数返回", size=15, align="center")
d.line(X0, 440, X0 + W, 440, arrow="block")
d.text(X0 + W - 60, 446, 60, 24, "时间", size=15, align="right")

d.footer(40, 484, "读图：子测试还没跑，外层函数已经返回。它们要用的东西不能靠 defer 收尾，要用 t.Cleanup。", w=720)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
