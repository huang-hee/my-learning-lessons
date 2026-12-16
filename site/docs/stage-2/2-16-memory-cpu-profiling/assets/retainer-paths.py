"""配图：两处泄漏的保留路径——从 GC 根出发，经过哪些引用挂住了不再需要的对象。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import SMALL, LessonDiagram, export

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "retainer-paths")

d = LessonDiagram(
    "保留路径：是谁挂住了这些对象",
    "从 GC 根出发顺着引用能走到的对象都不会被回收；DevTools 的 Retainers 面板从对象往根的方向列出这条路",
    scheme="macaron",
)

W, H, X1, X2, Y0, GAP = 300, 58, 60, 470, 130, 88
root = d.box(265, Y0, 300, H, "GC 根", "模块作用域、调用栈、全局对象", role="ext")

left = [
    ("renderCache", "Map，render.ts 的模块级变量", "lav"),
    ("table", "Map 内部的数组", "white"),
    ("RenderedMessage × 1000", "每打开一条新消息多一个", "peach"),
    ("html、plain", "两段长字符串", "white"),
]
right = [
    ("settings._events.change", "EventEmitter 上的监听器数组", "lav"),
    ("onChange()", "streamReply 里注册的闭包", "mint"),
    ("turn", "闭包抓住的变量", "white"),
    ("TurnState × 1000", "每轮回复多一个", "peach"),
]
ids_l, ids_r = [], []
for i, (title, sub, role) in enumerate(left):
    ids_l.append(d.box(X1, Y0 + (i + 1) * GAP + 20, W, H, title, sub, role=role))
for i, (title, sub, role) in enumerate(right):
    ids_r.append(d.box(X2, Y0 + (i + 1) * GAP + 20, W, H, title, sub, role=role))
d.edge(root, ids_l[0], src="BL", dst="T")
d.edge(root, ids_r[0], src="BR", dst="T")
for ids in (ids_l, ids_r):
    for a, b in zip(ids, ids[1:]):
        d.edge(a, b, src="B", dst="T")

bottom = Y0 + 5 * GAP + 20
d.text(X1, bottom, W, 28, "第一处：缓存没有上限", size=SMALL, bold=True, align="center")
d.text(X2, bottom, W, 28, "第二处：监听器没有移除", size=SMALL, bold=True, align="center")
d.panel(
    X1,
    bottom + 40,
    X2 + W - X1,
    "怎么断开",
    [
        "缓存：设上限，满了删掉最久没用的那条，RenderedMessage 就到不了根。",
        "监听器：一轮结束时 settings.off('change', onChange)，闭包和它抓住的 TurnState 一起变成不可达。",
        "Retainers 面板里看到的顺序和图里相反：最上面是对象本身，越往下离根越近。",
    ],
)
d.legend(X1, bottom + 210, [("peach", "一直增长的对象"), ("lav", "长期存在的容器"), ("mint", "闭包")])
export(d, NAME)
