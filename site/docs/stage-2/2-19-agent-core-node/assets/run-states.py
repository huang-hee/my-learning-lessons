"""配图：任务状态机。三个未结束的状态可以互相转移，三个终态之间不再转移。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "run-states")

d = LessonDiagram("任务状态机", "任务有哪些状态，由什么事件触发转移，哪里结束", scheme="macaron")

W, H = 200, 84
X1, X2, X3 = 80, 380, 680  # 三列的左边
mid = lambda x: x + W / 2  # noqa: E731

start = d.dot(mid(X1) - 11, 110, "start")
group = d.group(40, 190, 880, 250, dashed=True)
# 框的说明放在右上角，避开从上方进入 queued 的线
d.text(X2, 204, 520, 26, "未结束：可以取消；服务重启后一律改为 failed", size=16, bold=True, align="right")
queued = d.box(X1, 260, W, H, "queued", "已创建，等执行器", role="lav")
running = d.box(X2, 260, W, H, "running", "请求模型、执行工具", role="key")
waiting = d.box(X3, 260, W, H, "waiting_approval", "等用户确认工具调用", role="lav")

completed = d.box(X1, 540, W, H, "completed", "run.completed", role="ok")
failed = d.box(X2, 540, W, H, "failed", "run.failed", role="bad")
cancelled = d.box(X3, 540, W, H, "cancelled", "run.cancelled", role="bad")

d.edge(start, queued, "POST /v1/runs", src="B", dst="T", label_offset=-0.45)
d.edge(queued, running, "run.started", src="R", dst="L")
d.edge(running, waiting, "要确认", src="RT", dst="LT")
d.edge(waiting, running, "收到决定", src="LB", dst="RB")

d.edge(running, completed, "没有工具调用", src="BL", dst="T", points=[(X2 + W / 4, 480), (mid(X1), 480)])
d.edge(running, failed, "出错", src="B", dst="T", label_offset=-0.5)
d.edge(group, cancelled, "取消", src=((mid(X3) - 40) / 880, 1), dst="T")
d.edge(group, failed, "重启后", src=((X2 + W * 0.75 - 40) / 880, 1), dst="TR", label_offset=-0.4)

y = d.panel(
    40,
    660,
    880,
    "唯一终态",
    [
        "completed、failed、cancelled 是终态：进入之后状态和事件都不再变化。",
        "running 进入 failed 的原因：模型请求出错或超时、工具超时、超过 8 步、意外错误。",
        "每个任务恰好有一个终态事件，而且它是最后一个事件。取消和完成同时发生时，先写进数据库的算数。",
        "写终态用带条件的更新：UPDATE runs … WHERE status NOT IN（三个终态），改到 1 行的一方才写终态事件。",
    ],
)
d.legend(40, y + 24, [("lav", "未结束"), ("key", "执行中"), ("ok", "成功终态"), ("bad", "失败或取消"), ("edge", "转移")])
d.footer(40, y + 60, "读图：线上文字是触发转移的事件；从虚线框出发的线，对框里的三个状态都成立。")

export(d, NAME)
