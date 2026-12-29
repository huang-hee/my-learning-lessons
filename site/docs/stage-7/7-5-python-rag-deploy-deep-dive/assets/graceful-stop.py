"""配图：收到 SIGTERM 以后，进程按什么顺序退出。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = LessonDiagram("SIGTERM 以后，谁先停、谁做完", "从左到右是时间。平台到宽限期结束就发 SIGKILL", scheme="macaron")
t = d.t
START, KILL = 260, 880


def bar(y, label, x0, x1, text, role):
    """一段工作。字写在 SIGTERM 那条虚线的右边。"""
    d.text(40, y + 14, 150, 28, label, size=17, bold=True)
    d.box(x0, y, x1 - x0, 58, "", role=role)
    d.text(START + 14, y + 17, x1 - START - 20, 24, text, size=15)


bar(150, "新请求", 190, 370, "还会来一点", "white")
d.box(370, 150, 510, 58, "已经从流量里摘掉，不再进来", role="note", size=15)
bar(236, "SSE 流", 190, 440, "继续推送", "white")
d.box(440, 236, 250, 58, "补一条「正在重启」，结束", role="peach", size=15)
bar(322, "索引作业", 190, 560, "手上这件写完，再确认", "mint")
d.box(560, 322, 320, 58, "不领新的", role="note", size=15)
bar(408, "连接池", 190, 690, "流和作业还在用", "white")
d.box(690, 408, 130, 58, "关闭，退出", role="lav", size=15)
for x, text in [(START, "SIGTERM"), (KILL, "SIGKILL")]:
    d.line(x, 128, x, 490, color=t.stroke("bad"), width=2.5, dashed=True)
    d.text(x - 60, 494, 120, 26, text, size=16, bold=True, align="center", color=t.stroke("bad"))
d.footer(40, 545, "读图：收到信号后还接了一小会儿新请求，因为摘流量要时间传到各处。全部收尾要赶在右边的虚线之前。")
export(d, NAME)
