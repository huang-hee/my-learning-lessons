"""配图：ReconnectingSocket 的四个状态和触发迁移的事件。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=18, sub_size=15, edge_label_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "socket-states")

d = Diagram("重连客户端的四个状态", "state 什么时候变，由什么触发", scheme="macaron")

W, H = 210, 76
start = d.dot(48, 160, "start")
connecting = d.box(100, 133, W, H, "connecting", "第一次连接", role="lav")
opened = d.box(470, 133, W, H, "open", "收发消息、发心跳", role="key")
waiting = d.box(470, 383, W, H, "reconnecting", "等退避时间，再新建连接", role="apricot")
closed = d.box(100, 383, W, H, "closed", "不再重连", role="ext")

d.edge(start, connecting, src="R", dst="L")
d.edge(connecting, opened, "onopen", src="R", dst="L")
d.edge(opened, waiting, "close 事件\n或心跳超时", src="BL", dst="TL")
d.edge(waiting, opened, "onopen", src="TR", dst="BR")
d.edge(connecting, waiting, "没连上", src="RB", dst="LT", points=[(390, 190), (390, 402)])
d.edge(waiting, closed, "close()", src="LB", dst="RB")

bottom = d.box(
    40,
    500,
    700,
    150,
    "每个状态要做的事",
    "open：失败次数清零，发出排队的消息，开始心跳\n"
    "reconnecting：等 random() × min(上限, 基数 × 2^失败次数) 毫秒；send 进队列\n"
    "closed：任何状态调用 close() 都到这里，清掉定时器和队列\n"
    "旧连接的回调先摘掉再关闭，它迟到的 close 事件不再起作用",
    role="note",
    align="left",
    extra="spacingLeft=20;",
)
d.legend(
    40,
    674,
    [("lav", "连接中"), ("key", "已连上"), ("apricot", "等待重连"), ("ext", "已关闭"), ("edge", "触发迁移")],
)
d.footer(40, 704, "读图：实心圆是起点；线上文字是让状态改变的事件或调用。open、connecting 调用 close() 同样到 closed，图上省略。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
