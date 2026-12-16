"""配图：一次任务里的两种事件。模型事件只覆盖一次模型请求；任务事件覆盖整个任务，每个都有序号。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "event-layers")

d = LessonDiagram("一次任务里的两种事件", "自上而下是时间顺序：模型事件只在服务端，浏览器收到的是带序号的任务事件", scheme="macaron")

# 三列：模型接口、Agent 服务、浏览器收到的任务事件
CX = [40, 350, 680]
CW = [270, 290, 270]
TOP, ROW, GAP = 170, 66, 14
rows = 8
bottom = TOP + rows * (ROW + GAP) + 10
for x, w, label in zip(CX, CW, ["模型接口（模型事件）", "Agent 服务", "浏览器（任务事件）"]):
    d.group(x - 14, 120, w + 28, bottom - 120 + 10, label, label_size=16)


def y(row):
    return TOP + row * (ROW + GAP)


def span(first, last):
    return y(first), y(last) + ROW - y(first)


def event(row, seq, name):
    return d.box(CX[2], y(row), CW[2], ROW, f"{seq}  {name}", role="mint", size=15)


# 模型的两次请求
y1, h1 = span(1, 2)
req1 = d.box(CX[0], y1, CW[0], h1, "第 1 次请求", "tool_call.started … tool_call.completed\nfinished：tool_calls", role="peach")
y2, h2 = span(5, 6)
req2 = d.box(CX[0], y2, CW[0], h2, "第 2 次请求", "text.delta「已保存」\nfinished：stop", role="peach")

# 服务端做的事
s0 = d.box(CX[1], y(0), CW[1], ROW, "开始执行", role="lav")
s1 = d.box(CX[1], y1, CW[1], h1, "记录工具调用", "save_note 需要确认", role="lav")
s3 = d.box(CX[1], y(3), CW[1], ROW, "等用户确认", "收到批准后继续", role="key")
s4 = d.box(CX[1], y(4), CW[1], ROW, "执行 save_note", role="lav")
s5 = d.box(CX[1], y2, CW[1], h2, "转发回复的文字", role="lav")
s7 = d.box(CX[1], y(7), CW[1], ROW, "没有工具调用，结束", role="lav")

events = [
    event(0, 1, "run.started"),
    event(1, 2, "tool.requested"),
    event(2, 3, "tool.approval_required"),
    event(3, 4, "tool.approval_resolved"),
    event(4, 5, "tool.completed"),
    event(5, 6, "message.delta"),
    event(6, 7, "message.completed"),
    event(7, 8, "run.completed"),
]

d.edge(req1, s1, src="R", dst="L")
d.edge(req2, s5, src="R", dst="L")
d.edge(s0, events[0], src="R", dst="L")
d.edge(s1, events[1], src=(1, 33 / 146), dst="L")
d.edge(s1, events[2], src=(1, 113 / 146), dst="L")
d.edge(s3, events[3], src="R", dst="L")
d.edge(s4, events[4], src="R", dst="L")
d.edge(s5, events[5], src=(1, 33 / 146), dst="L")
d.edge(s5, events[6], src=(1, 113 / 146), dst="L")
d.edge(s7, events[7], src="R", dst="L")

y_end = d.panel(
    40,
    bottom + 30,
    910,
    "两种事件的区别",
    [
        "模型事件描述一次模型请求，没有序号，只有服务端看得到（请求模型要密钥）。",
        "任务事件描述整个任务，包括两次请求之间执行工具、等用户确认。每个任务事件都有序号，先存进数据库再推送。",
    ],
)
d.legend(40, y_end + 24, [("peach", "模型请求"), ("lav", "服务端的处理"), ("key", "等用户"), ("mint", "任务事件"), ("edge", "产生")])
d.footer(40, y_end + 60, "读图：同一行的三格是同一时刻；任务事件前面的数字是序号 seq。")

export(d, NAME)
