"""配图：一把锁管住任务表、队列和名额，执行在锁外面。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=14, edge_label_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "one-lock")

d = Diagram("改状态都在锁里，执行任务在锁外", "Workers 是 2：两个 goroutine 各占一个名额", scheme="macaron")

api = d.box(20, 163, 150, 80, "调用方", "HTTP 接口等", role="peach")
sub = d.box(20, 380, 150, 80, "订阅者", "NextEvents", role="peach")

d.band(290, 116, 230, 380, "", label_w=230)
d.text(290, 124, 230, 26, "Runner：同一把锁", size=16, bold=True, align="center")
table = d.box(310, 170, 190, 66, "records", "每个任务的状态和事件", role="lav")
queue = d.box(310, 276, 190, 66, "queue", "等名额的任务", role="lav")
slots = d.box(310, 380, 190, 80, "running", "占用的名额 ≤ Workers", role="lav")

w1 = d.box(610, 170, 170, 66, "goroutine", "executeAttempt", role="mint")
w2 = d.box(610, 387, 170, 66, "goroutine", "executeAttempt", role="mint")
timer = d.box(610, 269, 170, 80, "定时器", "等待重试，不占名额", role="apricot")

d.edge(api, table, "Submit", src="R", dst="L")
d.edge(table, queue, src="B", dst="T")
d.edge(queue, slots, "dispatch", src="B", dst="T")
d.edge(slots, w2, "启动", src="R", dst="L", key=True)
d.edge(w1, table, "finish", src="L", dst="R")
d.line(290, 420, 170, 420, arrow="block", dashed=True)
d.text(174, 390, 112, 24, "关闭 changed", size=15, align="center")
d.edge(timer, queue, "重新排队", src="L", dst="R", dashed=True)

d.footer(40, 520, "读图：左右两边的代码要改状态，都得先拿到中间这把锁。worker 执行时不拿锁。", w=740)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
