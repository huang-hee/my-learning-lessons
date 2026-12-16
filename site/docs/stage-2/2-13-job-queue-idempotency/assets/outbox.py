"""配图：发件箱。业务写入和「要发的消息」写进同一个事务，转发器再把消息发到外部，收的一方按编号去重。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import LessonDiagram, export

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "outbox")

d = LessonDiagram("发件箱：先写进库里，再转发出去", "消息要发到数据库之外时，补上「提交」和「发出」之间的缝", scheme="macaron")

d.group(40, 110, 460, 250, "一个事务（PostgreSQL）", dashed=True)
req = d.box(70, 160, 180, 70, "请求", sub="新建会话", role="peach")
ses = d.box(300, 140, 180, 64, "sessions", sub="写入一行", role="white")
box = d.box(300, 250, 180, 64, "outbox", sub="写入要发的消息", role="white")
d.edge(req, ses, src=(1, 0.3), dst=(0, 0.5))
d.edge(req, box, src=(1, 0.7), dst=(0, 0.5), points=[(275, 209), (275, 282)])

relay = d.box(640, 250, 190, 64, "转发器", sub="for update skip locked", role="mint")
broker = d.box(900, 250, 190, 64, "外部消息服务", sub="另一个服务、消息队列", role="lav")
consumer = d.box(900, 400, 190, 64, "收消息的一方", sub="按 event_id 去重", role="soft")
d.edge(box, relay, "① 取出", src=(1, 0.5), dst=(0, 0.5))
d.edge(relay, broker, "② 发出", src=(1, 0.5), dst=(0, 0.5))
d.edge(relay, box, "③ 标记已发", src=(0.5, 1), dst=(0.5, 1), points=[(735, 350), (390, 350)])
d.edge(broker, consumer, src=(0.5, 1), dst=(0.5, 0))
d.panel(40, 390, 700, "各种失败的结果", [
    "事务回滚：会话和消息都没有，不会发出不存在的会话的消息",
    "消息服务连不上：消息留在 outbox，转发器下次再发，不会丢",
    "② 之后、③ 之前转发器崩溃：下次又发一遍，所以收的一方要去重",
], kind="note")
d.footer(40, 540, "读图：只用 PostgreSQL 做队列时，jobs 表本身就是发件箱，入队传事务里的连接即可。", w=1050)
export(d, NAME)
