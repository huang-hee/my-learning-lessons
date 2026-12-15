"""配图：Agent 服务核心的模块分层，以及一次任务里数据怎样流动。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "architecture")

d = LessonDiagram("Agent 服务核心的结构", "一次任务里，请求、事件和数据经过哪些模块", scheme="macaron")

LX, LW = 40, 120  # 分层带标签栏
BX, BW = 40, 850  # 分层带
CW = 180  # 列宽
A, B, C = 180, 430, 680  # 三列的左边
H = 76

rows = [
    ("客户端", None, 120, 110),
    ("接口层", "routes/", 250, 110),
    ("执行层", "runner/", 380, 110),
    ("事件层", "events/", 510, 110),
    ("存储层", "db/ · store/", 640, 110),
]
for label, sub, y, h in rows:
    d.band(BX, y, BW, h, label, sub, label_w=LW)

client = d.box(A, 137, C + CW - A, H, "浏览器里的前端", "fetch 读事件流，记住最后收到的序号", role="peach")

cancel = d.box(A, 267, CW, H, "取消 · 确认", "POST …/cancel\n…/approvals/{id}", role="lav")
create = d.box(B, 267, CW, H, "发起任务", "POST /v1/runs", role="lav")
stream = d.box(C, 267, CW, H, "事件流", "GET …/events", role="lav")

active = d.box(A, 397, CW, H, "ActiveRuns", "取消信号 · 等确认", role="lav")
executor = d.box(B, 397, CW, H, "Executor", "请求模型、执行工具", role="key")
llm = d.box(C, 397, CW, H, "模型服务", "OpenAI 兼容接口", role="ext")

run_events = d.box(A, 527, B + CW - A, H, "RunEvents", "事件的唯一写入口：先落库再推送，终态只写一次", role="key")
bus = d.box(C, 527, CW, H, "EventBus", "进程内存里的发布订阅", role="lav")

db = d.box(A, 652, C + CW - A, 86, "SQLite", "sessions · runs · events · messages · tool_calls", role="mint", shape="cyl")


# client、db 横跨三列，run_events 横跨两列：端口取与某一列中线对齐的相对位置
cw = C + CW - A
d.edge(client, cancel, "取消 / 确认", src=((A + CW / 2 - A) / cw, 1), dst="T")
d.edge(client, create, "① 发起", src=((B + CW / 2 - A) / cw, 1), dst="T")
d.edge(client, stream, "④ 订阅", src=((C + CW / 2 - A) / cw, 1), dst="T")

d.edge(create, executor, "start，不等它", src="B", dst="T")
d.edge(cancel, active, "abort / 唤醒", src="B", dst="T")
d.edge(executor, active, "登记", src="L", dst="R")
d.edge(executor, llm, "② 请求", src="R", dst="L")

rw = B + CW - A
d.edge(executor, run_events, "③ 写事件", src="B", dst=((B + CW / 2 - A) / rw, 0))
d.edge(run_events, bus, "发布", src="R", dst="L")
d.edge(run_events, db, "事务写入", src="B", dst=((A + rw / 2 - A) / cw, 0))

# 右侧外侧通道：总线把实时事件推给事件流；事件流查库补发
d.edge(bus, stream, "实时", src="R", dst="RB", dashed=True, points=[(C + CW + 25, 565), (C + CW + 25, 324)])
d.edge(stream, db, "补发", src="RT", dst="R", points=[(C + CW + 60, 286), (C + CW + 60, 695)])

y = d.panel(
    40,
    770,
    850,
    "这张图要记住的三件事",
    [
        "所有事件只经 RunEvents 写入：在事务里写 events 表，提交之后才发布到总线。",
        "事件流连接先订阅总线，再查库补发游标之后的事件，按序号去重后发给客户端。",
        "ActiveRuns 和 EventBus 只在进程内存里，服务重启后就没有了；数据库里的东西还在。",
    ],
)
d.legend(
    40,
    y + 24,
    [("peach", "客户端"), ("lav", "模块"), ("key", "核心模块"), ("mint", "存储"), ("ext", "外部服务"),
     ("edge", "调用"), ("edge-dashed", "推送")],
)
d.footer(40, y + 60, "读图：横带自上而下是分层；带圈的数字是一次任务的先后顺序；虚线是总线推给事件流的实时事件。")

export(d, NAME)
