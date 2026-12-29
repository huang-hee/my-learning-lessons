"""配图：两轮模拟面试各考什么，低分回哪里补。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = LessonDiagram("两轮模拟面试，各考什么", "第一轮考讲，第二轮考做。低分的那一项先补，再换一套题重来", scheme="macaron")
LEFT, RIGHT, W = 60, 500, 380
d.group(LEFT - 20, 116, W + 40, 500, "第一轮 · 50 分钟")
d.group(RIGHT - 20, 116, W + 40, 500, "第二轮 · 45 分钟")
first = [
    ("自述和深挖 · 10 分钟", "拿一条能打开的证据", "lav"),
    ("设计 · 15 分钟", "框图，或者试点的范围和门槛", "key"),
    ("两次变化 · 10 分钟", "讲完设计才揭开", "apricot"),
    ("反问和复盘 · 15 分钟", "打分，只挑一处下次改", "mint"),
]
second = [
    ("技术问答 · 10 分钟", "三道题，每题一个追问", "lav"),
    ("现场排障 · 20 分钟", "一份有毛病的代码，能运行、能判题", "key"),
    ("条件变化，或客户对话 · 8 分钟", "前端改设计，FDE 当面说坏消息", "apricot"),
    ("复盘 · 7 分钟", "判题满足几条，说错了哪一句", "mint"),
]
for x, items in [(LEFT, first), (RIGHT, second)]:
    prior = None
    for index, (title, sub, role) in enumerate(items):
        box = d.box(x, 166 + index * 108, W, 74, title, sub, role=role)
        if prior is not None:
            d.edge(prior, box, src="B", dst="T")
        prior = box
d.footer(40, 640, "读图：两轮可以隔一天做。通过线是第一轮 7 分以上、第二轮 6 分以上，而且没有一项是 0 分。")
export(d, NAME)
