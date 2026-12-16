"""配图：客户端断开时，取消信号怎样从连接一路传到模型。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "cancel-flow")

d = LessonDiagram("断开时，取消怎样传到模型", "res 的 close 是唯一的入口；无论服务端这时在等什么，都要能被同一个 signal 叫停", scheme="macaron")

W = 330
user = d.box(40, 140, W, 76, "用户关掉页面 / 点停止", "浏览器断开 TCP 连接", role="peach")
close = d.box(40, 290, W, 76, "res 的 close 事件", "writableFinished 为 false", role="lav")
abort = d.box(40, 440, W, 76, "controller.abort()", "signal.aborted 变成 true", role="key")
d.edge(user, close, "服务端的套接字关闭")
d.edge(close, abort)

d.box(470, 290, 330, 76, "不能用 req 的 close", "它在请求体读完时就触发，和断开无关", role="bad")

up = d.box(40, 600, W, 96, "情况一：在等模型的下一片", "模型里的 fetch / sleep\n收到 signal，抛出 AbortError", role="mint")
drain = d.box(470, 600, 330, 96, "情况二：在等 drain", "once(res, 'drain', { signal })\n抛出 AbortError", role="mint")
d.edge(abort, up)
d.edge(abort, drain, src="R", dst="T")

fin = d.box(40, 780, 760, 76, "生成器结束，finally 执行", "情况一由模型自己结束；情况二由 for await 调用生成器的 return()", role="apricot")
d.edge(up, fin, dst=(0.217, 0))
d.edge(drain, fin, src="B", dst=(0.783, 0))

d.footer(40, 890, "读图：断开之后服务端可能卡在两处等待。只取消模型而不让等 drain 的那一步也听 signal，生成器就永远停在 yield 上。", w=760)

export(d, NAME)
