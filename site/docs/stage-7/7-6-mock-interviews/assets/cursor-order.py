"""配图：断点先走还是数据先落库，失败一次以后差在哪。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = LessonDiagram("写库失败一次，那一页还补得回来吗", "断点记着搬到哪张工单。写 1004～1006 时，数据库断开了一次", scheme="macaron")


def lane(x, title, steps, result, bad):
    d.group(x, 116, 420, 520, title)
    prior = None
    for index, (text, sub, role) in enumerate(steps):
        box = d.box(x + 30, 166 + index * 96, 360, 68, text, sub, role=role)
        if prior is not None:
            d.edge(prior, box, src="B", dst="T")
        prior = box
    d.box(x + 30, 550, 360, 68, result[0], result[1], role="bad" if bad else "ok", size=17)


lane(40, "先写断点，再写工单", [
    ("读到 1004～1006", "", "white"),
    ("断点写成 1006", "成功", "lav"),
    ("写工单", "数据库断开，失败", "apricot"),
    ("明晚从 1006 之后开始", "", "white"),
], ("1004～1006 再也不会读到", "断点说搬过了，库里没有"), True)
lane(500, "先写工单，再写断点", [
    ("读到 1004～1006", "", "white"),
    ("写工单", "数据库断开，失败，报错停下", "apricot"),
    ("断点还是 1003", "", "lav"),
    ("明晚从 1003 之后开始", "", "white"),
], ("重新读到这三张", "同一个编号再写一次是覆盖，不会重复"), False)
d.footer(40, 660, "读图：两边都失败了一次。区别只在断点有没有越过没落库的工单。")
export(d, NAME)
