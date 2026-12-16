"""配图：reduceRun 里的任务状态，以及触发转移的事件。图上没有的转移一律不算数。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "run-states")

d = LessonDiagram("任务状态和触发转移的事件", "status 只在收到这些事件时改变；图上没有的转移，忽略并记进 illegalEvents", scheme="macaron")

W, H = 210, 84
X1, X2, X3 = 60, 370, 720  # 三列的左边
mid = lambda x: x + W / 2  # noqa: E731

start = d.dot(mid(X1) - 11, 110, "start")
group = d.group(30, 190, 930, 300, dashed=True)
d.text(X2 - 20, 204, 570, 26, "未结束：canCancel 为 true，canSend 为 false", size=16, bold=True, align="right")
queued = d.box(X1, 300, W, H, "queued", "initialRun", role="lav")
running = d.box(X2, 300, W, H, "running", "文字、工具事件在此生效", role="key")
waiting = d.box(X3, 300, W, H, "waiting_approval", "canApprove 看这里", role="lav")

completed = d.box(X1, 600, W, H, "completed", "记下 output", role="ok")
failed = d.box(X2, 600, W, H, "failed", "记下 error", role="bad")
cancelled = d.box(X3, 600, W, H, "cancelled", "", role="bad")

d.edge(start, queued, src="B", dst="T")
d.edge(queued, running, "run.started", src="R", dst="L")
d.edge(running, waiting, "tool.approval_required", src="T", dst="T", points=[(mid(X2), 260), (mid(X3), 260)])
d.edge(waiting, running, "tool.approval_resolved", src="B", dst="BR", points=[(mid(X3), 440), (X2 + W * 0.75, 440)])

d.edge(running, completed, "run.completed", src="BL", dst="T", points=[(X2 + W / 4, 540), (mid(X1), 540)])
d.edge(group, failed, "run.failed", src=((mid(X2) + 40 - 30) / 930, 1), dst=(0.69, 0))
d.edge(group, cancelled, "run.cancelled", src=((mid(X3) - 30) / 930, 1), dst="T")

y = d.panel(
    30,
    730,
    930,
    "这张图怎么变成代码",
    [
        "每条线是迁移表 ALLOWED 里的一项：事件类型 → 允许它出现的状态。",
        "message.delta、message.completed、tool.requested、tool.completed、tool.failed 只能出现在 running，不改变 status。",
        "三个终态不在表的任何一行里：任务结束后，什么事件都不再生效，canSend 变成 true。",
    ],
)
d.legend(30, y + 24, [("lav", "未结束"), ("key", "执行中"), ("ok", "成功终态"), ("bad", "失败或取消"), ("edge", "事件")])
d.footer(30, y + 60, "读图：线上文字是触发转移的事件类型；从虚线框出发的线，对框里的三个状态都成立。")

export(d, NAME)
