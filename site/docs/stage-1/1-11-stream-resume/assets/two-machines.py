"""配图：连接状态和任务状态是两个独立的状态机，只在任务进入终态时相连。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "two-machines")

d = LessonDiagram("两个状态机", "连接断开、重连多少次，任务都在服务端继续", scheme="macaron")

W, H = 170, 70
# 左：连接状态
d.group(30, 120, 480, 660, "连接状态（useRunEvents 维护）", label_size=16)
LX1, LX2 = 60, 320
idle = d.box(LX1, 180, W, H, "idle", "还没有任务", role="lav")
connecting = d.box(LX1, 320, W, H, "connecting", "第一次连接", role="lav")
opened = d.box(LX2, 320, W, H, "open", "正在接收", role="key")
failed = d.box(LX1, 470, W, H, "failed", "不再重连", role="bad")
retrying = d.box(LX2, 470, W, H, "retrying", "等待后再连", role="apricot")
closed = d.box(LX2, 620, W, H, "closed", "任务已结束", role="ok")

d.edge(idle, connecting, "有了任务 id", src="B", dst="T")
d.edge(connecting, opened, "200", src="R", dst="L")
d.edge(opened, retrying, "断线、空闲超时", src=(0.3, 1), dst=(0.3, 0), label_offset=-0.2)
d.edge(retrying, opened, "连上", src=(0.75, 0), dst=(0.75, 1))
d.edge(connecting, failed, "4xx", src="B", dst="T")
d.edge(retrying, failed, "4xx", src="L", dst="R")
d.edge(opened, closed, "终态事件", src="R", dst="R", points=[(LX2 + W + 25, 355), (LX2 + W + 25, 655)])
d.edge(retrying, closed, "204", src="B", dst="T")
d.edge(connecting, closed, "204", src="L", dst="L", points=[(45, 355), (45, 655)], label_offset=0.6)

# 右：任务状态
d.group(540, 120, 440, 660, "任务状态（reduceRun 算出）", label_size=16)
RX1, RX2 = 570, 790
W2 = 160
queued = d.box(RX1, 180, W2, H, "queued", role="lav")
running = d.box(RX1, 320, W2, H, "running", role="key")
waiting = d.box(RX2, 320, W2, H, "waiting_approval", role="lav", size=15)
done = d.box(RX1, 620, 380, H, "completed / failed / cancelled", "三个终态", role="ok")

d.edge(queued, running, "run.started", src="B", dst="T")
d.edge(running, waiting, "", src="RT", dst="LT")
d.edge(waiting, running, "", src="LB", dst="RB")
d.edge(running, done, "终态事件", src="B", dst=(0.25, 0))
d.edge(waiting, done, "", src="B", dst=(0.75, 0))

# 唯一的联系：任务进入终态，连接不再需要
d.edge(done, closed, "进入终态 → 连接 closed", src=(0.15, 1), dst="B", dashed=True, points=[(RX1 + 57, 740), (LX2 + W / 2, 740)])

y = d.panel(
    30,
    810,
    940,
    "两者怎么相处",
    [
        "页面上可以同时是「重连中」和「执行中」：网络断了，任务还在服务端跑，这是真实情况。",
        "连接状态只由 Hook 自己的请求结果改变；任务状态只由事件改变。重连不会让任务状态倒退。",
        "唯一的联系：任务进入终态后，不会再有事件，连接转为 closed、不再重连。",
        "图上的 4xx 不含 408、429：这两个是暂时的，按退避重连。204 是连接时收到的回答：任务已结束，游标之后没有事件。",
    ],
)
d.legend(30, y + 24, [("key", "正常进行"), ("apricot", "重连中"), ("ok", "结束"), ("bad", "失败"), ("edge-dashed", "两者的联系")])
d.footer(30, y + 60, "读图：左右两张图各自独立变化，只有虚线把它们连起来。")

export(d, NAME)
