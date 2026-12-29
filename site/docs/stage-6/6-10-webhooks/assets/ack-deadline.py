"""配图：处理完再答和落库就答，在发送方只等 10 秒时的不同结果。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import LessonDiagram, export

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "ack-deadline")

d = LessonDiagram("发送方只等 10 秒，处理要 40 秒", "同一个事件，两种应答时机", scheme="macaron")


def half(x0, title):
    d.text(x0, 112, 480, 30, title, size=18, bold=True)
    return d.seq(
        [("s", "发送方", "等 10 秒", "peach"), ("r", "接收端", "处理要 40 秒", "mint")],
        x0=x0,
        y0=150,
        gap=300,
        head_w=170,
        head_h=60,
    )


a = half(40, "处理完再答")
a.msg("s", "r", "第 1 次投递")
a.note("s", "s", "10 秒没有应答，\n算失败", kind="bad", width=170)
a.msg("s", "r", "第 2 次投递")
a.note("s", "s", "10 秒没有应答，\n算失败", kind="bad", width=170)
a.note("r", "r", "两次处理都做完了，\n两条核对任务", kind="bad", width=200)
ya = a.finish()

b = half(600, "落库就答")
b.msg("s", "r", "第 1 次投递")
b.note("r", "r", "写进收件表，\n几毫秒", kind="soft", width=200)
b.msg("r", "s", "202")
b.note("s", "s", "送达，不再重试", kind="soft", width=170)
b.note("r", "r", "后台处理 40 秒，\n一条核对任务", kind="soft", width=200)
yb = b.finish()
d.footer(40, max(ya, yb) + 16, "读图：左边两次处理都成功了，发送方却认为都失败，还会接着发。", w=900)
export(d, NAME)
