"""配图：一次真实演练的时间线，流量比例和每个窗口的结论。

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

NAME = os.path.join(HERE, "drill-timeline")

d = Diagram("八秒里发生了什么", "node src/main.ts 的一次真实运行，故障是 cut", scheme="macaron")

X0, SECOND = 130, 82
x = lambda second: X0 + second * SECOND  # noqa: E731

d.text(20, 150, 100, 60, "v2 的流量", size=16, bold=True)
d.text(20, 250, 100, 60, "看哪一版", size=16, bold=True)
d.text(20, 320, 100, 60, "失败率", size=16, bold=True)
d.text(20, 390, 100, 60, "窗口结论", size=16, bold=True)

d.box(x(0) + 2, 180, 2 * SECOND - 4, 34, "10%", role="apricot")
d.box(x(2) + 2, 150, 2 * SECOND - 4, 64, "50%", role="apricot")
d.box(x(4) + 2, 150, 2 * SECOND - 4, 64, "50%", "已注入故障", role="apricot")
d.box(x(6) + 2, 196, 2 * SECOND - 4, 18, "", role="note")
d.text(x(6), 166, 2 * SECOND, 26, "0%", size=17, bold=True, align="center")

rates = ["0%", "0%", "0%", "0%", "94%", "100%", "0%", "0%"]
for second, rate in enumerate(rates):
    bad = rate not in ("0%",)
    version = "v2" if second < 6 else "v1"
    d.box(x(second) + 3, 256, SECOND - 6, 46, version, role="apricot" if version == "v2" else "mint")
    d.text(x(second), 326, SECOND, 46, rate, size=17, bold=bad, align="center")
    d.box(x(second) + 3, 396, SECOND - 6, 46, "breach" if bad else "ok", role="bad" if bad else "ok", size=16)

for second, label in ((2, "放到 50%"), (4, "注入 cut"), (6, "切回 v1"), (8, "确认恢复")):
    d.line(x(second), 136, x(second), 462, dashed=True)
    d.text(x(second) - 60, 466, 120, 26, label, size=15, align="center")

d.footer(20, 510, "读图：每格是一秒的窗口。连续两个 breach 才切回，切回后连续两个 ok 才算恢复。", w=780)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
