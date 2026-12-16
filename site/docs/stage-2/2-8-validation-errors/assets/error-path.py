"""配图：一个错误从抛出到响应和日志的路径。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(node_size=17, sub_size=14, edge_label_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "error-path")

d = Diagram("一个错误从抛出到响应和日志", "所有抛出来的东西先变成 AppError，再按状态码决定对外说什么、对内记什么", scheme="macaron")

# 左列：错误从哪来
sources = [
    ("parse(schema, …)", "字段不合法 → invalid_request", "lav"),
    ("服务层 throw AppError", "not_found、session_busy …", "lav"),
    ("Fastify 自己的错", "JSON 格式不对、请求体太大", "apricot"),
    ("意外的异常", "数据库报错、throw 字符串", "bad"),
]
boxes = [d.box(40, 140 + i * 100, 300, 76, t, s, role=r) for i, (t, s, r) in enumerate(sources)]

conv = d.box(430, 140, 240, 376, "toAppError", "认识的原样用；\n其余包成\ninternal_error，\n原错误放进 cause", role="key")
for i, b in enumerate(boxes):
    d.edge(b, conv, src="R", dst=(0, (178 + i * 100 - 140) / 376))

client = d.box(780, 150, 400, 96, "响应 / error 事件", "{ error: { code, message, details? } }\n500 只说「服务内部出错了」", role="peach")
log = d.box(780, 400, 400, 96, "日志（status ≥ 500）", "err：原文、cause 链、堆栈\nreqId 和响应头 x-request-id 一致", role="mint")
d.edge(conv, client, "对外", src=(1, (198 - 140) / 376), dst="L")
d.edge(conv, log, "对内", src=(1, (448 - 140) / 376), dst="L")

d.text(40, 560, 1140, 60,
       "读图：调用方的错（4xx）原样告诉调用方怎么改；程序的错（5xx）对外只给错误码，原文、SQL 和堆栈只进日志，靠请求编号把两边对上。",
       size=15, color=d.t.muted, valign="top")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
