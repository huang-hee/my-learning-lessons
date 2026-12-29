"""配图：事件循环的几个阶段，以及每个回调之后清空的两条队列。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = LessonDiagram("一圈里谁先谁后", "每执行完一个回调，先清空 nextTick，再清空微任务", scheme="macaron")
t = d.t
timers = d.box(60, 130, 220, 90, "定时器", "setTimeout、setInterval", role="peach")
poll = d.box(400, 130, 260, 90, "等 I/O 并执行回调", "readFile、网络", role="mint")
check = d.box(780, 130, 220, 90, "check", "setImmediate", role="apricot")
d.edge(timers, poll, "", src="R", dst="L")
d.edge(poll, check, "", src="R", dst="L")
d.edge(check, timers, "下一圈", src="T", dst="T", points=[(890, 100), (170, 100)])
d.group(60, 300, 940, 190, "任何一个回调执行完，马上做这两件事", fill=t.soft, label_size=17)
tick = d.box(180, 360, 300, 90, "1. nextTick 队列", "process.nextTick，取到空为止", role="lav")
micro = d.box(600, 360, 300, 90, "2. 微任务队列", "Promise 回调、queueMicrotask", role="lav")
d.edge(tick, micro, "", src="R", dst="L")
d.footer(60, 520, "读图：微任务里再排微任务，会一直留在下面这一格，上面那一圈转不动。")
export(d, NAME)
