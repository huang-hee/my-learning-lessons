"""配图：等的人超时走了，名额该什么时候还。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = LessonDiagram("等的人走了，模型调用还在跑", "两个名额，每行是一次提问。先后照日志里的 r5、r6、r7 画", scheme="macaron")
t = d.t
X, K = 190, 250


def row(y, label, waits, runs, note, bad=False):
    """waits：排队的起止；runs：模型真正在跑的起止；第 1 秒是等的人离开的时刻。"""
    d.text(60, y + 14, 120, 28, label, size=17, bold=True)
    if waits:
        d.box(X + waits[0] * K, y, (waits[1] - waits[0]) * K, 54, "排队", role="white", size=15)
    if runs:
        d.box(X + runs[0] * K, y, (runs[1] - runs[0]) * K, 54, "" if runs[0] < 1 else note, role="bad" if bad else "lav", size=15)
        if runs[0] < 1:  # 字写在虚线右边，免得被虚线穿过
            d.text(X + 1.08 * K, y + 15, 320, 24, note, size=15)


def half(top, title, third):
    d.text(60, top, 860, 28, title, size=18, bold=True)
    row(top + 44, "第一个人", None, (0.0, 2.4), "模型一直在写，没有人等了")
    row(top + 110, "第二个人", None, (0.1, 2.5), "模型一直在写，没有人等了")
    third(top + 176)
    x = X + 1.0 * K
    d.line(x, top + 38, x, top + 236, color=t.stroke("bad"), width=2.5, dashed=True)


half(120, "提前还名额：第三个人马上拿到，模型那边超过两个", lambda y: row(y, "第三个人", None, (1.2, 1.95), "去调模型，返回 429", bad=True))
half(400, "等调用结束再还：第三个人排队，模型那边一直是两个", lambda y: row(y, "第三个人", (1.2, 2.4), (2.4, 2.9), "轮到了"))
x = X + 1.0 * K
d.text(x - 150, 645, 300, 26, "前两个人等到期限，离开", size=16, bold=True, align="center", color=t.stroke("bad"))
d.footer(60, 690, "读图：紫色是模型那边真正在跑的调用。虚线之后前两条还在，名额就不能算空。")
export(d, NAME)
