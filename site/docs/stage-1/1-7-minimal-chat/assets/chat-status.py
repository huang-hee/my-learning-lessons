"""配图：useChatStream 的三个状态和触发迁移的事件。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=13, edge_label_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "chat-status")

d = Diagram("对话的三个状态", "status 什么时候变，由什么触发", scheme="macaron")

W, H = 190, 72
Y = 140
start = d.dot(52, Y + H / 2 - 11, "start")
idle = d.box(120, Y, W, H, "idle", "可以发送", role="lav")
streaming = d.box(470, Y, W, H, "streaming", "正在生成", role="key")
error = d.box(820, Y, W, H, "error", "显示说明和重试", role="bad")

d.edge(start, idle, src="R", dst="L")
d.edge(idle, streaming, "send()", src="RT", dst="LT")
d.edge(streaming, idle, "收到 [DONE]\n或 stop()", src="LB", dst="RB")
d.edge(streaming, error, "非 2xx、断流、\n网络出错", src="RT", dst="LT")
d.edge(error, streaming, "retry() 或 send()", src="B", dst="B", points=[(915, 290), (565, 290)])

bottom = d.panel(
    40,
    340,
    970,
    "不改变状态的情况",
    [
        "stop() 中断请求后，fetch 或读取会以 AbortError 结束："
        "先查 signal.aborted，是自己中断的就直接返回，不进 error",
        "组件卸载时中断请求，同样不进 error；streaming 期间再次 send() 直接忽略",
    ],
)
d.legend(
    40,
    bottom + 24,
    [("lav", "空闲"), ("key", "进行中"), ("bad", "出错"), ("edge", "触发迁移的事件")],
)
d.footer(40, bottom + 56, "读图：实心圆是起点；线上文字是让状态改变的调用或事件。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
