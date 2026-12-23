"""配图：一件事从业务数据走到用户的通知，经过两个数据库事务和一个消息队列。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=14, edge_label_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "outbox-flow")

d = Diagram("一条通知走过的路", "两个事务，中间隔着 Redis；每一跳都可能重复，不会丢", scheme="macaron")
d.group(40, 112, 270, 200, "事务一：RunService.finish", label_size=15)
runs = d.box(60, 156, 230, 52, "runs", "状态改成 succeeded", role="mint", shape="rect")
outbox = d.box(60, 236, 230, 56, "outbox", "要发的事件，sent_at 为空", role="mint")
relay = d.box(420, 236, 190, 56, "OutboxRelay", "按编号顺序取", role="lav")
d.edge(outbox, relay, src="R", dst="L", label="① 取")

d.group(40, 372, 780, 116, "Redis：每个分区一个流，同一个会话总在同一个流", label_size=15)
for i in range(4):
    d.box(62 + i * 188, 416, 172, 54, f"notify:{i}", "一条一条往后追加", role="apricot")
d.line(515, 292, 515, 416, arrow="block")
d.text(524, 318, 260, 24, "② XADD，成功后标记 sent_at", size=14)

cons = d.box(62, 550, 270, 56, "NotificationConsumer", "每个分区一个线程，一次一条", role="lav")
d.line(148, 470, 148, 550, arrow="block")
d.text(158, 498, 200, 24, "③ 领一条", size=14)
d.line(290, 550, 290, 470, arrow="block", dashed=True)
d.text(300, 498, 160, 24, "⑤ XACK 确认", size=14)

d.group(450, 520, 370, 200, "事务二：NotificationHandler.handle", label_size=15)
d.box(470, 562, 330, 44, "processed_events：编号", role="mint")
d.box(470, 612, 330, 44, "notifications：一条通知", role="mint")
d.box(470, 662, 330, 44, "inboxes：未读数加一", role="mint")
d.line(332, 584, 470, 584, arrow="block")
d.text(340, 590, 110, 24, "④ 处理", size=14)

d.text(40, 640, 380, 80, "死在 ② 之后、标记之前：再发一遍\n死在 ④ 之后、⑤ 之前：再投递一遍\n两种重复都由 processed_events 挡住", size=14)
d.text(40, 738, 780, 26, "读图：每一步都是先做、再标记，所以中断只会造成重复，去重只在最后一站做一次。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
