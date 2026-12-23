"""配图：任务里直接阻塞和 spawn_blocking 的线程占用对比，时刻来自 examples 的 heartbeat 输出。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=14, edge_label_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "blocking-threads")

d = Diagram(
    "同一次 300 毫秒的阻塞，占住的线程不同",
    "心跳任务每 50 毫秒要跳一次，运行时只有一条线程",
    scheme="macaron",
)

X0, STEP, BAR = 180, 62, 46  # 时间原点、50 毫秒的宽度、一条的高度


def axis(y, bottom):
    for i in range(0, 9, 2):
        x = X0 + i * STEP
        d.text(x - 40, y, 80, 22, f"{i * 50}", size=15, color=d.t.muted, align="center")
        d.line(x, y + 24, x, bottom, dashed=True, width=1, color=d.t.border)


def lane(y, name):
    d.text(52, y, 126, BAR, name, size=16, bold=True)


def beat(y, at):
    d.box(X0 + at / 50 * STEP - 17, y, 34, BAR, "跳", role="mint", size=16)


d.group(40, 110, 700, 178, "① 任务里直接 thread::sleep", label_size=17)
axis(144, 270)
lane(196, "运行时线程")
d.box(X0, 196, 6 * STEP - 20, BAR, "阻塞 300 毫秒，心跳轮不到", role="bad", size=16)
for at in (300, 350, 400):
    beat(196, at)

d.group(40, 312, 700, 252, "② 交给 spawn_blocking", label_size=17)
axis(346, 546)
lane(398, "运行时线程")
for at in (50, 100, 150):
    beat(398, at)
d.box(X0 + 3 * STEP + 34, 398, 4 * STEP, BAR, "空着，能做别的任务", role="pending", size=16)
lane(476, "阻塞线程池")
d.box(X0, 476, 6 * STEP, BAR, "另一条线程睡 300 毫秒", role="peach", size=16)

d.footer(40, 584, "读图：横轴是毫秒。阻塞没有消失，只是换到一条专门用来阻塞的线程上。", w=700)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
