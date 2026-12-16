"""配图：Node 事件循环的各个阶段，以及每个回调执行完后先清空 nextTick 队列、再清空微任务队列。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import LessonDiagram, export

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "loop-phases")

d = LessonDiagram(
    "Node 事件循环的一轮",
    "按阶段依次处理各自的队列；任何一个回调执行完，都先清空 nextTick 队列，再清空微任务队列",
    scheme="macaron",
)

X0, Y0 = 40, 130
W, H, GAP = 168, 112, 30
phases = [
    ("timers", "到点的 setTimeout、\nsetInterval", "lav"),
    ("pending", "上一轮推迟的\n少数系统回调", "white"),
    ("poll", "I/O 回调：文件读完、\n收到数据；没事做\n时在这里等", "mint"),
    ("check", "setImmediate", "peach"),
    ("close", "close 事件，如\nsocket.on('close')", "white"),
]
ids = []
for i, (name, sub, role) in enumerate(phases):
    ids.append(d.box(X0 + i * (W + GAP), Y0, W, H, name, sub, role=role))
for a, b in zip(ids, ids[1:]):
    d.edge(a, b, None, src="R", dst="L")
right = X0 + 4 * (W + GAP) + W
d.edge(ids[-1], ids[0], "下一轮", src="B", dst="B",
       points=[(right - W / 2, Y0 + H + 40), (X0 + W / 2, Y0 + H + 40)])

# 每个回调之后
PY = Y0 + H + 90
d.group(X0, PY, right - X0, 200, "任何一个阶段里，每执行完一个回调")
sx = X0 + 30
cb = d.box(sx, PY + 60, 200, 100, "一个回调", "定时器、I/O、\nsetImmediate……", role="lav")
nt = d.box(sx + 270, PY + 60, 230, 100, "清空 nextTick 队列", "process.nextTick\n排进来的", role="apricot")
mt = d.box(sx + 570, PY + 60, 260, 100, "清空微任务队列", "Promise 回调、await 之后、\nqueueMicrotask", role="apricot")
d.edge(cb, nt, None, src="R", dst="L")
d.edge(nt, mt, None, src="R", dst="L")
d.edge(mt, nt, "又排了 nextTick\n就再来一遍", src="T", dst="T", dashed=True,
       points=[(sx + 570 + 130, PY + 44), (sx + 270 + 115, PY + 44)], label_offset=0)

d.footer(
    X0,
    PY + 220,
    "读图：和 1.1 的浏览器比，没有渲染这一步，多了 check 阶段（setImmediate）和优先级更高的 nextTick 队列；poll 阶段没事做时，事件循环就在这里等。",
    w=right - X0,
)
export(d, NAME)
