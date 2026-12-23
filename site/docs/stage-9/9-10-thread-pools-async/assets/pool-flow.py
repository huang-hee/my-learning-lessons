"""配图：提交一个任务后，线程池依次判断什么，对应 PoolFlow.java 里的 7 个任务。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=14, edge_label_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "pool-flow")

d = Diagram("提交一个任务，线程池怎么决定", "核心 2、最大 4、队列 2，连续来 7 个不会结束的任务", scheme="macaron")

start = d.box(150, 110, 160, 48, "execute(任务)", role="peach", shape="pill")
QUESTIONS = [
    ("线程数 < 核心数？", "新建线程，马上执行", "任务 1、2", "key"),
    ("队列还有空位？", "放进队列，等空出来的线程", "任务 3、4", "mint"),
    ("线程数 < 最大数？", "再新建线程，马上执行", "任务 5、6", "key"),
]
previous = start
for i, (question, action, tasks, role) in enumerate(QUESTIONS):
    y = 200 + i * 130
    ask = d.box(100, y, 260, 90, question, role="lav", shape="diamond", size=16)
    d.edge(previous, ask, "否" if i else None, src="B", dst="T")
    result = d.box(460, y + 12, 290, 66, action, tasks, role=role, sub_color=d.t.bg if role == "key" else None)
    d.edge(ask, result, "是", src="R", dst="L")
    previous = ask
reject = d.box(100, 590, 260, 66, "执行拒绝策略", "任务 7", role="pending")
d.edge(previous, reject, "否", src="B", dst="T")
d.footer(40, 684, "读图：先排队，队列满了才加线程。队列没有上限时，第三个判断永远轮不到，最大线程数形同虚设。", w=740)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
