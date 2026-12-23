"""配图：Java 版 Agent 服务的分层、线程和通知。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=14, edge_label_size=15, panel_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "architecture")

d = Diagram("一个任务经过哪些类", "从上往下五层；同一层里的方框是不同的线程或不同的职责", scheme="macaron")

d.group(40, 100, 800, 130)
d.text(56, 106, 500, 24, "HTTP 层：每个请求一个虚拟线程", size=16, bold=True)
filters = d.box(60, 142, 210, 68, "过滤器链", "跨域，再认密钥", role="apricot")
run_api = d.box(320, 142, 220, 68, "RunController", "发起、取消、确认", role="apricot")
stream = d.box(590, 142, 230, 68, "EventStreamController", "一条连接占一个线程", role="apricot", size=16)

d.group(40, 270, 800, 130)
d.text(56, 276, 500, 24, "业务层：每个方法一个事务", size=16, bold=True)
service = d.box(320, 312, 220, 68, "RunService", "create、cancel、approve", role="lav")
bus = d.box(590, 312, 230, 68, "EventBus", "只传「有新事件」", role="peach")

d.group(40, 440, 800, 230)
d.text(56, 446, 460, 24, "执行层：每个任务一个虚拟线程，自己不开事务", size=16, bold=True)
executor = d.box(320, 482, 220, 68, "RunExecutor", "一步一步循环", role="mint")
client = d.box(60, 482, 210, 68, "ChatClient", "流式请求模型服务", role="mint")
tools = d.box(60, 582, 210, 68, "ToolCallRunner", "执行工具、等用户确认", role="mint")

d.group(40, 730, 800, 130)
d.text(56, 736, 460, 24, "写库层：每个方法一个事务", size=16, bold=True)
journal = d.box(320, 772, 220, 68, "RunJournal", "一步的结果一起写", role="lav")
events = d.box(590, 772, 230, 68, "RunEvents", "事件唯一的写入口", role="lav")

d.group(40, 900, 800, 130)
d.text(56, 906, 500, 24, "数据层：整个服务只有一个连接", size=16, bold=True)
db = d.box(320, 942, 220, 68, "各个 Store", "JdbcClient，SQLite", role="ext")

d.edge(filters, run_api, src="R", dst="L")
d.edge(run_api, service, src="B", dst="T")
d.edge(service, executor, "提交后", src="B", dst="T", dashed=True)
d.edge(executor, client, src="L", dst="R")
d.edge(executor, tools, src="L", dst="R", points=[(295, 516), (295, 616)])
d.edge(executor, journal, src="B", dst="T")
d.edge(tools, journal, src=(0.96, 1), dst="L", points=[(262, 806)])
d.edge(journal, events, src="R", dst="L")
# 三条线都进 RunEvents 的顶边，拐角从外到内错开，互不相交
d.edge(service, events, "取消、确认", src="R", dst=(0.36, 0), points=[(574, 346), (574, 682), (672.8, 682)], label_offset=-0.62)
d.edge(executor, events, src="R", dst=(0.22, 0), points=[(560, 516), (560, 700), (640.6, 700)])
d.edge(tools, events, src=(1, 0.8), dst=(0.08, 0), points=[(546, 636.4), (546, 718), (608.4, 718)])
d.edge(journal, db, src="B", dst="T")
d.edge(events, db, src="B", dst="R", points=[(705, 976)])
d.edge(events, bus, "提交后", src=(0.65, 0), dst=(0.65, 1), dashed=True)
d.edge(bus, stream, "叫醒", src="T", dst="B", dashed=True)

d.legend(40, 1052, [("apricot", "接 HTTP"), ("lav", "开事务"), ("mint", "执行任务"), ("peach", "内存里的通知"), ("ext", "存储")])
d.footer(40, 1084, "读图：实线是方法调用；虚线是事务提交之后才送出的通知。事件流被叫醒后，自己去数据库里读。", w=800)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
