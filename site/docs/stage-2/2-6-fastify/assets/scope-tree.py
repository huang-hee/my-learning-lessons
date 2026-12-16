"""配图：本课服务的插件作用域树，以及钩子和装饰器分别挂在哪一层。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "scope-tree")

d = LessonDiagram("插件的作用域树", "钩子只对注册它的作用域和下面的子作用域生效；fp 包过的插件不另开作用域", scheme="macaron")

root = d.box(40, 130, 760, 96, "根作用域：Fastify({ genReqId, … })", "requestId（fp）→ onSend 钩子挂在这里：所有响应都带 x-request-id\nGET /healthz、404 处理函数也在这一层", role="lav")
api = d.box(40, 300, 760, 96, "子作用域 /api（app.register 的回调）", "auth（fp）→ onRequest 钩子和 request.userId 挂在这里\n/healthz 不在这一层，不受鉴权影响", role="key")
chat = d.box(40, 470, 360, 96, "chatRoute", "POST /api/chat\npreClose 钩子", role="mint")
ses = d.box(440, 470, 360, 96, "sessionRoutes", "GET /api/sessions/:id\n响应 Schema", role="mint")
d.edge(root, api)
d.edge(api, chat, src=(0.237, 1), dst="T")
d.edge(api, ses, src=(0.763, 1), dst="T")

bad = d.box(40, 640, 760, 110, "如果 auth 不用 fp 包：它自己成了 /api 下的又一个子作用域", "onRequest 钩子挂在 auth 自己那一层，那一层没有任何路由\nchatRoute、sessionRoutes 是它的兄弟，不经过这个钩子：不带密钥也能访问", role="bad")

d.footer(40, 780, "读图：箭头从父作用域指向子作用域。父作用域的钩子、装饰器会传给子作用域，子作用域的不会传回父作用域，也不会传给兄弟。", w=760)

export(d, NAME)
