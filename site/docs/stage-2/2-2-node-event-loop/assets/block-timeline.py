"""配图：一次 200 毫秒的同步导出怎样拖慢期间到达的健康检查，以及监控的定时器怎样发现它。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import SMALL, LessonDiagram, export

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "block-timeline")

END = 300
X0, PX = 200, 3.0


def tx(ms: float) -> float:
    return X0 + ms * PX


d = LessonDiagram(
    "一次阻塞怎样拖慢别的请求",
    "0 毫秒时开始一次 200 毫秒的同步导出；期间每 50 毫秒到达一个健康检查",
    scheme="macaron",
)

AX_Y = 140
for tick in range(0, 251, 50):
    d.line(tx(tick), AX_Y, tx(tick), AX_Y + 6, color=d.t.stroke("ext"), width=1)
    d.text(tx(tick) - 50, AX_Y - 30, 100, 24, f"{tick} 毫秒", size=SMALL, color=d.t.muted, align="center")
d.line(tx(0), AX_Y + 6, tx(250), AX_Y + 6, color=d.t.stroke("ext"), width=1)

# 主线程
Y1 = AX_Y + 30
d.band(20, Y1, tx(END) + 20 - 20, 90, "主线程", None, label_w=160)
d.box(tx(0), Y1 + 18, 200 * PX, 54, "/api/export：JSON.stringify 60 万条", role="lav")
for i, at in enumerate((20, 70, 120, 170)):
    d.box(tx(200 + i * 4), Y1 + 18, 4 * PX - 2, 54, "", role="mint")
d.box(tx(216), Y1 + 18, 6 * PX, 54, "", role="peach")

# 健康检查
Y2 = Y1 + 110
d.band(20, Y2, tx(END) + 20 - 20, 4 * 44 + 16, "健康检查\n（每个只要 1 毫秒）", None, label_w=160)
for i, at in enumerate((20, 70, 120, 170)):
    y = Y2 + 8 + i * 44
    done = 200 + (i + 1) * 4
    d.line(tx(at), y + 22, tx(done), y + 22, color=d.t.stroke("mint"), width=3, dashed=True)
    d.box(tx(at) - 6, y + 12, 12, 20, "", role="mint")
    d.text(tx(done) + 10, y + 6, 200, 32, f"到达后 {done - at} 毫秒才返回", size=SMALL, color=d.t.text)

# 监控
Y3 = Y2 + 4 * 44 + 16 + 20
d.band(20, Y3, tx(END) + 20 - 20, 80, "监控的定时器\n每 10 毫秒", None, label_w=160)
d.line(tx(10), Y3 + 40, tx(216), Y3 + 40, color=d.t.font("peach"), width=2, dashed=True)
d.box(tx(10) - 6, Y3 + 30, 12, 20, "", role="peach")
d.text(tx(12), Y3 + 4, 420, 28, "本该在 10 毫秒执行", size=SMALL, color=d.t.font("peach"))
d.text(tx(222), Y3 + 16, 300, 50, "晚了约 200 毫秒\n→ onBlocked", size=SMALL, bold=True, color=d.t.font("peach"))

bottom = Y3 + 80
d.legend(20, bottom + 20, [("lav", "导出"), ("mint", "健康检查"), ("peach", "监控")])
d.footer(
    20,
    bottom + 56,
    "读图：慢的是导出，日志里却是健康检查一个个变慢；它们到达时主线程被占着，只能等导出结束。监控的定时器同样被推迟，晚了多久就说明主线程被占了多久。",
    w=tx(END),
)
export(d, NAME)
