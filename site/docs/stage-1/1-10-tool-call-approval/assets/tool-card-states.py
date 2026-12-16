"""配图：工具调用的进度（1.9 的 ToolCallStatus）和卡片上显示的文字。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "tool-card-states")

d = LessonDiagram("工具调用的进度和卡片上的文字", "每个方框是一种 status，下面一行是卡片上显示的字", scheme="macaron")

W, H = 200, 84
X1, X2, X3 = 70, 520, 820
mid = lambda x: x + W / 2  # noqa: E731

start = d.dot(mid(X1) - 11, 110, "start")
requested = d.box(X1, 200, W, H, "requested", "执行中", role="lav")
waiting = d.box(X2, 200, W, H, "waiting_approval", "等待确认 + 三个按钮", role="key")
approved = d.box(X2, 400, W, H, "approved", "执行中", role="lav")
rejected = d.box(X3, 200, W, H, "rejected", "已拒绝", role="bad")
completed = d.box(X1, 600, W, H, "completed", "成功，显示结果", role="ok")
failed = d.box(X2, 600, W, H, "failed", "失败，显示错误说明", role="bad")
failed_rej = d.box(X3, 600, W, H, "failed（tool_rejected）", "已拒绝", role="bad")

d.edge(start, requested, "tool.requested", src="B", dst="T", label_offset=-0.3)
d.edge(requested, waiting, "tool.approval_required", src="R", dst="L")
d.edge(waiting, approved, "approve", src="B", dst="T")
d.edge(waiting, rejected, "reject", src="R", dst="L")
d.edge(requested, completed, "tool.completed", src="B", dst="T", label_offset=-0.5)
d.edge(requested, failed, "tool.failed", src="L", dst="B", points=[(40, 242), (40, 740), (mid(X2), 740)], label_offset=0.3)
d.edge(approved, completed, "tool.completed", src="L", dst=(0.8, 0), points=[(X1 + W * 0.8, 442)])
d.edge(approved, failed, "tool.failed", src="B", dst="T")
d.edge(rejected, failed_rej, "tool.failed", src="B", dst="T")

y = d.panel(
    20,
    780,
    1000,
    "卡片的规则",
    [
        "requested 和 approved 都显示「执行中」：自动执行的工具一请求就开始执行，需要确认的工具批准后才开始。",
        "只有 waiting_approval、而且任务正在等这一个调用（canApprove）时，才显示批准、拒绝、修改参数。",
        "任务已经结束、调用还没有结果时，显示「未完成」或「未执行」。",
    ],
)
d.legend(20, y + 24, [("lav", "执行中"), ("key", "等用户"), ("ok", "成功"), ("bad", "失败或拒绝"), ("edge", "事件")])
d.footer(20, y + 60, "读图：线上文字是让进度改变的事件；approve、reject 是 tool.approval_resolved 里的 decision。")

export(d, NAME)
