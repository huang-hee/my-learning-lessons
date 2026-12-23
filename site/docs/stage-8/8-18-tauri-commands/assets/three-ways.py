"""配图：页面和 Rust 之间的三种消息：invoke、Channel、事件

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=14, edge_label_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "three-ways")

d = Diagram("三种消息，各有各的去向", "谁发起、发几次、谁能收到", scheme="macaron")

rows = [
    (110, "invoke", "一问一答"),
    (300, "Channel", "一次调用\n多条消息"),
    (490, "事件", "一条广播\n各窗口都能收"),
]
for y, name, note in rows:
    d.band(20, y, 740, 160, name, label_w=150)
    d.text(28, y + 92, 134, 44, note, size=14, color=d.t.muted, align="center", valign="top")

d.box(190, 150, 190, 80, "页面", "await invoke(…)", role="white")
d.box(550, 150, 190, 80, "read_policy", "Ok 或 Err，只有一次", role="lav")
d.line(380, 172, 550, 172, arrow="block")
d.line(550, 208, 380, 208, arrow="block")
d.text(385, 146, 160, 22, "命令名 + 参数", size=14, align="center")
d.text(385, 212, 160, 22, "resolve / reject", size=14, align="center")

d.box(190, 340, 190, 80, "页面", "channel.onmessage", role="white")
d.box(550, 340, 190, 80, "explain_policy", "on_event.send(…)", role="mint")
for y in (358, 386, 412):
    d.line(550, y, 380, y, arrow="block")
d.text(400, 337, 130, 20, "started", size=14, align="center")
d.text(400, 365, 130, 20, "delta …", size=14, align="center")
d.text(400, 391, 130, 20, "done", size=14, align="center")

d.box(190, 505, 190, 58, "主窗口", role="white")
d.box(190, 577, 190, 58, "记录窗口", role="white")
d.box(550, 530, 190, 80, "read_policy", "app.emit(…)", role="peach")
d.line(550, 555, 380, 534, arrow="block", points=[(465, 555), (465, 534)])
d.line(550, 585, 380, 606, arrow="block", points=[(465, 585), (465, 606)])

d.text(20, 668, 740, 24, "读图：前两种回给发起调用的页面，事件发给所有窗口，不需要谁先调用。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
