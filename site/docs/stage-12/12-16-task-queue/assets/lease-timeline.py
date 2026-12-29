"""配图：租约从领取到过期，再到第二个 worker 接手的时间线。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(subtitle_size=15, node_size=17, sub_size=14, edge_label_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "lease-timeline")

d = Diagram(
    "租约到期后，两个 worker 同时在做同一个任务",
    "worker A 忽略了取消信号；时间从左往右",
    scheme="macaron",
)

LEFT, TIMEOUT, EXPIRE, LATE, RIGHT = 130, 380, 460, 640, 800
for x, clock, label in (
    (LEFT, "10:00:00", "A 领取"),
    (TIMEOUT, "10:00:58", "执行超时"),
    (LATE, "10:01:20", "A 才返回"),
):
    d.text(x - 60, 118, 120, 22, clock, size=15, bold=True, align="center")
    d.text(x - 60, 140, 120, 22, label, size=15, align="center")
    d.line(x, 166, x, 440, dashed=True)
d.text(EXPIRE - 45, 166, 130, 22, "10:01:00 到期", size=15, bold=True)
d.line(EXPIRE, 192, EXPIRE, 440, dashed=True)

d.text(40, 215, 80, 40, "租约", size=17, bold=True)
d.box(LEFT, 210, TIMEOUT - LEFT, 48, "A 的租约：执行时间", role="lav")
d.box(TIMEOUT, 210, EXPIRE - TIMEOUT, 48, "宽限 2 秒", role="apricot", size=15)
d.box(EXPIRE, 210, RIGHT - EXPIRE, 48, "B 的租约", role="key")

d.text(40, 290, 80, 40, "worker A", size=17, bold=True)
d.box(LEFT, 285, LATE - LEFT, 48, "第 1 次尝试还在跑，可能已经调了下游", role="lav")
d.box(LATE + 10, 285, RIGHT - LATE - 10, 48, "旧结果被拒绝", role="bad", size=16)

d.text(40, 365, 80, 40, "worker B", size=17, bold=True)
d.box(EXPIRE, 360, RIGHT - EXPIRE, 48, "第 2 次尝试，也会调下游", role="key")

d.box(EXPIRE, 422, LATE - EXPIRE, 36, "两个都在跑", role="note", size=16)

d.text(40, 478, 760, 24, "读图：队列只能拒绝 A 交回的结果，拦不住 A 在到期前后已经发出去的请求。", size=15, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
