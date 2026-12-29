"""配图：时限 5 秒的两次读取。一次在时限内重试成功，一次要等的时间太长，立刻报错。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import SMALL, LessonDiagram, export

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "time-budget")

d = LessonDiagram("重试和等待，都算在同一个时限里", "timeoutMs 是 5000，横轴是从调用开始的秒数", scheme="macaron")
LEFT, SCALE, H = 60, 165, 48


def at(second):
    return LEFT + second * SCALE


def row(y, title, parts, end):
    d.text(LEFT, y, 860, 28, title, size=17, bold=True)
    for start, stop, label, role in parts:
        d.box(at(start), y + 72, (stop - start) * SCALE, H, label, role=role, size=15, dashed=role == "soft")
    for start, stop, label, _ in end:
        d.text(at(start), y + 40, (stop - start) * SCALE, 26, label, size=SMALL, align="center")


row(120, "等得起：第 3 次成功，一共 2.9 秒", [
    (0, 0.3, "①", "bad"), (0.3, 0.5, "", "soft"), (0.5, 0.7, "②", "bad"), (0.7, 2.7, "照 Retry-After 等 2 秒", "soft"), (2.7, 2.9, "③", "mint"),
], [(-0.1, 0.45, "503", ""), (0.4, 0.85, "429", ""), (2.55, 3.05, "成功", "")])
row(300, "等不起：对方要求等 60 秒，剩下不到 5 秒，立刻报错", [
    (0, 0.3, "①", "bad"),
], [(-0.1, 0.45, "429", "")])
d.text(at(0.3) + 16, 372, 620, H, "抛出 http，带着 status 429 和 retryAfterMs 60000，由调用方决定什么时候再来", size=SMALL)

axis = 456
d.line(at(0), axis, at(5.25), axis, arrow="block")
for tick in range(6):
    d.line(at(tick), axis - 6, at(tick), axis + 6)
    d.text(at(tick) - 30, axis + 10, 60, 24, f"{tick}", size=SMALL, align="center")
d.line(at(5), 150, at(5), axis - 8, dashed=True)
d.text(at(5) - 130, 120, 120, 28, "时限到这里", size=SMALL, align="right")
bottom = d.legend(LEFT, axis + 50, [("bad", "失败的请求"), ("soft", "等待"), ("mint", "成功的请求")])
d.footer(LEFT, axis + 90, "读图：第 ①、② 次之间的 0.2 秒是 SDK 自己定的退避；取消也能打断等待，不用等到下一次请求。", w=880)
export(d, NAME)
