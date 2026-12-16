"""配图：实时网关在工作台里的位置。客户端一条 WebSocket 订阅多个主题，网关按（密钥, 任务）共用上游的 SSE，Redis 只放票据和会话通知。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "architecture")

d = LessonDiagram("实时网关的位置", "客户端只连网关；任务事件来自 Agent 服务，Redis 只在实例之间传话", scheme="macaron")

BX, BW, LW = 40, 900, 120
A, B, C = 180, 440, 700
CW, H = 220, 78
rows = [("客户端", "第 5、8 阶段", 120, 120), ("网关", "本节", 260, 150), ("后端", None, 430, 120)]
for label, sub, y, h in rows:
    d.band(BX, y, BW, h, label, sub, label_w=LW)

win_a = d.box(A, 141, CW, H, "浏览器窗口 A", "一条 WebSocket，多个订阅", role="peach")
win_b = d.box(B, 141, CW, H, "浏览器窗口 B", "订阅同一个会话", role="peach")
desk = d.box(C, 141, CW, H, "桌面端", "不带 Origin 的客户端", role="peach")

gw1 = d.box(A, 296, 250, 96, "网关实例 1", "RunFeed：按（密钥, 任务）共用上游\nSessionHub：会话通知、在线人数", role="key")
redis = d.box(470, 300, 150, 88, "Redis", "票据 · 会话频道", role="mint", shape="cyl")
gw2 = d.box(670, 296, 250, 96, "网关实例 2", "同一份代码，同一个前缀", role="lav")

agent = d.box(A, 451, 740, H, "Agent 服务（2.19）", "任务事件带序号，可以按序号重取；会话消息带 run_id", role="ext")

d.edge(win_a, gw1, "① 换票据 ② 握手 ③ 订阅", src="B", dst=(0.3, 0))
d.edge(win_b, gw1, "", src="B", dst=(0.8, 0))
d.edge(desk, gw2, "WebSocket", src="B", dst=(0.6, 0))
d.edge(gw1, redis, "", src="R", dst="L")
d.edge(redis, gw2, "", src="R", dst="L", dashed=True)
d.edge(gw1, agent, "SSE 事件流、发起任务、读会话消息", src="B", dst=(125 / 740, 0))
d.edge(gw2, agent, "", src="B", dst=(615 / 740, 0))
d.text(436, 400, 220, 24, "GETDEL 票据 · PUBLISH 通知", size=15, align="center")

y = d.panel(
    40,
    580,
    900,
    "这张图要记住的三件事",
    [
        "浏览器同一个域名的 HTTP/1.1 连接有上限，一个任务一条 SSE 很快用完；一条 WebSocket 可以同时订阅很多主题。",
        "网关只是转发和分发：任务事件的来源、序号、归属都在 Agent 服务，补发和续传都回到那里按序号取。",
        "Redis 发布订阅丢了消息不会重发，所以只拿它当「有新东西了」的提醒，丢了照样回上游补。",
    ],
)
d.legend(40, y + 24, [("peach", "客户端"), ("key", "本节写的网关"), ("ext", "上游"), ("mint", "存储"), ("edge", "请求"), ("edge-dashed", "推送")])
d.footer(40, y + 60, "读图：自上而下是客户端、网关、后端三层；带圈数字是一个窗口连上网关的先后顺序。")

export(d, NAME)
