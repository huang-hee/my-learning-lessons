"""配图：Fastify 一个请求经过的钩子，以及出错时走哪条路。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "hook-order")

d = LessonDiagram("一个请求经过的钩子", "左列是正常顺序；任何一步出错都转到右边的 onError，再回到 onSend", scheme="macaron")

W, H, X, GAP = 380, 60, 40, 26
steps = [
    ("onRequest", "还没读请求体：鉴权放这里", "lav"),
    ("preParsing", "可以改写原始的请求体流", "lav"),
    ("解析请求体", "超过 bodyLimit 回 413，不是 JSON 回 400", "apricot"),
    ("preValidation", "", "lav"),
    ("按 Schema 校验", "不符合回 400", "apricot"),
    ("preHandler", "", "lav"),
    ("处理函数", "return 一个值，或 reply.send(…)", "key"),
    ("preSerialization", "按响应 Schema 序列化之前（流不经过）", "lav"),
    ("onSend", "最后能改响应头和正文：写回 x-request-id", "lav"),
    ("onResponse", "响应发完之后：记日志、计时", "mint"),
]
boxes = []
y = 130
for title, sub, role in steps:
    boxes.append(d.box(X, y, W, H, title, sub or None, role=role))
    y += H + GAP
for a, b in zip(boxes, boxes[1:]):
    d.edge(a, b)

ey = 130 + 6 * (H + GAP)
err = d.box(560, ey, 260, H, "onError", "记日志用，不能改掉错误", role="bad")
d.edge(boxes[2], err, "出错", src="R", dst=(0.2, 0), dashed=True)
d.edge(boxes[4], err, src="R", dst=(0.5, 0), dashed=True)
d.edge(boxes[6], err, "抛错", src="R", dst="L", dashed=True)
d.edge(err, boxes[8], "错误响应", src="B", dst="R", dashed=True)

d.footer(X, y + 10, "读图：钩子按注册它的作用域生效。onRequest 返回了响应（比如 401）时，后面的步骤直接跳过，只走 onSend 和 onResponse。", w=780)

export(d, NAME)
