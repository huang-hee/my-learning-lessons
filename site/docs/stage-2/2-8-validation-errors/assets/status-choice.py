"""配图：选状态码和错误码时依次问的几个问题。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(node_size=17, sub_size=14, edge_label_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "status-choice")

d = Diagram("选哪个状态码：从上往下问", "先认人，再看请求；分清是谁的错、能不能重试，再落到具体的错误码", scheme="macaron")

questions = [
    ("没带密钥或密钥不对？", "401", "unauthorized", "带 WWW-Authenticate"),
    ("请求本身的格式或字段不对？", "400", "invalid_request", "details.fields 列出字段"),
    ("不存在，或者不是你的？", "404", "not_found", "两种情况不区分"),
    ("和资源当前的状态冲突？", "409", "session_busy", "等状态变了再试"),
    ("太频繁，或服务暂时撑不住？", "429 / 503", "rate_limited / service_unavailable", "带 Retry-After，可以重试"),
]
Y0, STEP = 140, 116
prev = None
for i, (q, status, code, note) in enumerate(questions):
    y = Y0 + i * STEP
    qb = d.box(40, y, 400, 70, q, role="white")
    ab = d.box(560, y, 560, 70, f"{status}  {code}", note, role="peach" if i < 4 else "apricot")
    d.edge(qb, ab, "是", src="R", dst="L")
    if prev is not None:
        d.edge(prev, qb, "否", src="B", dst="T")
    prev = qb

last = d.box(40, Y0 + 5 * STEP, 400, 70, "都不是：程序的错", role="bad")
d.edge(prev, last, "否", src="B", dst="T")
ab = d.box(560, Y0 + 5 * STEP, 560, 70, "500  internal_error", "对外不给细节，对内日志留全", role="bad")
d.edge(last, ab, src="R", dst="L")

d.text(40, Y0 + 6 * STEP + 10, 1080, 50,
       "读图：前四类是调用方的错，改了请求再发；第五类是暂时的错，原样重发可能成功；最后一类是服务自己的错，调用方改不了。",
       size=15, color=d.t.muted, valign="top")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
