"""配图：线程池的排队与补位。任务先排队，有空闲线程就交给它；线程崩溃、任务被取消、关闭时各怎么处理。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import LessonDiagram, export

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "pool-flow")

d = LessonDiagram(
    "线程池：排队、交付、补位",
    "上限 2 个线程；每个线程一次只算一个任务，算完再取下一个",
    scheme="macaron",
)

Y = 140
run = d.box(20, Y + 60, 150, 70, "run(input)", "返回 Promise", role="white")
d.group(240, Y, 290, 200, "队列（先来先做）")
q = [d.box(260 + i * 88, Y + 70, 75, 60, f"任务 {5 - i}", role="lav", size=15) for i in range(3)]
d.group(640, Y, 280, 200, "线程（最多 2 个）")
t1 = d.box(660, Y + 45, 240, 60, "线程 1：任务 1", role="peach")
t2 = d.box(660, Y + 120, 240, 60, "线程 2：任务 2", role="peach")
done = d.box(1010, Y + 60, 130, 70, "结果", "交回给 run", role="mint")
d.edge(run, q[0], "排进队尾", src="R", dst="L")
d.edge(q[2], t1, "有空闲线程\n就交给它", src="R", dst=(0, 0.5), points=[(585, Y + 100), (585, Y + 75)])
d.edge(t1, done, "算完回消息", src="R", dst=(0, 0.3), points=[(955, Y + 75), (955, Y + 81)])

PY = Y + 240
rows = [
    ("线程崩溃（exit）", "手上的任务以 Error 拒绝；线程少了一个，有排队的任务就开新线程补上"),
    ("取消排队中的任务", "从队列里拿掉，以 signal.reason 拒绝，它不会开始"),
    ("取消正在算的任务", "JavaScript 的计算打断不了：terminate 这个线程，任务以 signal.reason 拒绝，再补新线程"),
    ("close()", "排队中和正在算的都以 Error 拒绝，terminate 所有线程，之后的 run 直接拒绝"),
]
for i, (title, text) in enumerate(rows):
    y = PY + i * 62
    d.box(20, y, 230, 50, title, role="apricot", size=15)
    d.text(270, y, 870, 50, text, size=15)

d.footer(20, PY + 4 * 62 + 10, "读图：线程数和「同时在算的任务数」都不超过上限；不管哪种结束方式，每个任务都恰好得到一个结果或一个错误。", w=1120)
export(d, NAME)
