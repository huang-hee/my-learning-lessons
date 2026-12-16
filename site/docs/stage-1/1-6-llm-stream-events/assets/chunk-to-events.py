"""配图：一次工具调用的分片（模拟模型 multi-tool 场景，带用量）逐片变成哪些 ModelEvent。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=15, sub_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "chunk-to-events")

d = Diagram("每一片变成什么事件", "一次 calculator 调用：左边是分片里有用的字段，右边是产生的 ModelEvent", scheme="macaron")

LX, LW = 40, 330  # 分片
RX, RW = 430, 330  # 事件
ROW_H, GAP = 58, 12
rows = [
    ("delta: { role, content: null }", None, None),
    ("tool_calls[0]: { id, name, arguments: '' }", "tool_call.started", "id、name 只在这一片"),
    ('tool_calls[0]: { arguments: \'{"expres\' }', "tool_call.arguments", None),
    ("tool_calls[0]: { arguments: 'sion\":\"1' }", "tool_call.arguments", None),
    ("tool_calls[0]: { arguments: '+2\"}' }", "tool_call.arguments", None),
    ("delta: {}，finish_reason: tool_calls", "tool_call.completed\nfinished", "先结束工具调用，再给结束原因"),
    ("choices: []，usage: { … }", "usage", "只有请求了用量才有这一片"),
    ("[DONE]", None, "正常结束；没收到就抛错"),
]
d.text(LX, 104, LW, 22, "分片里用到的字段", size=15, bold=True)
d.text(RX, 104, RW, 22, "ModelEvent", size=15, bold=True)
y = 134
for chunk, event, note in rows:
    left = d.box(LX, y, LW, ROW_H, chunk, role="ext" if event is None else "lav", size=14, bold=False, align="left", extra="spacingLeft=12;")
    if event is not None:
        right = d.box(RX, y, RW, ROW_H, event.replace("\n", " + "), note, role="key" if "completed" in event else "mint", size=15)
        d.edge(left, right, src="R", dst="L")
    elif note is not None:
        d.text(RX, y, RW, ROW_H, note, size=14, color=d.t.muted, align="left")
    else:
        d.text(RX, y, RW, ROW_H, "不产生事件：content 为 null", size=14, color=d.t.muted, align="left")
    y += ROW_H + GAP

d.legend(LX, y + 6, [("ext", "不产生事件"), ("lav", "产生事件的分片"), ("mint", "事件"), ("key", "工具调用结束")])
d.footer(LX, y + 36, "读图：从上到下是分片到达的顺序；参数原文一片片拼起来，结束原因那一片才解析成 JSON。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
