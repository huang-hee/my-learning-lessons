"""配图：一次运行的状态，以及哪些状态占用名额。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = LessonDiagram("一次运行的状态", "只有「执行中」占名额，等人的时候都让出来", scheme="macaron")
q = d.box(60, 240, 190, 84, "排队", "等本租户的名额", role="mint")
r = d.box(420, 240, 190, 84, "执行中", "占一个名额", role="key")
w = d.box(420, 460, 190, 84, "等人确认", "只在数据库里有一行", role="mint")
check = d.box(810, 480, 190, 84, "待核对", "写操作的结果不明", role="mint")
done = d.box(810, 140, 190, 70, "已完成", role="ok")
fail = d.box(810, 247, 190, 70, "已失败", role="bad")
stop = d.box(810, 354, 190, 70, "已取消", role="soft")
d.edge(q, r, "分到名额", src="RT", dst="LT")
d.edge(r, q, "进程重启，从存档续做", src="T", dst="T", points=[(515, 180), (155, 180)], dashed=True)
d.edge(r, w, "模型想做写操作", src="B", dst="T")
d.edge(w, q, "同意、拒绝、过期", src="L", dst="B", points=[(155, 502)])
d.edge(r, done, "写出结论", src="RT", dst="L", points=[(710, 261), (710, 175)])
d.edge(r, fail, "超出上限", src="R", dst="L")
d.edge(r, stop, "用户取消", src="RB", dst="L", points=[(710, 303), (710, 389)])
d.edge(r, check, "没有收到回应", src=(0.85, 1), dst="T", points=[(581, 440), (905, 440)], dashed=True)
d.edge(check, q, "人查明结果，补上单号", src="B", dst=(0.2, 1), points=[(905, 600), (98, 600)])
d.legend(60, 640, [("key", "占名额"), ("mint", "不占名额"), ("edge-dashed", "出了岔子")])
d.footer(60, 675, "读图：排队、等人确认时也能取消，图上省略。三种结局不能改，重试是一次新的运行。")
export(d, NAME)
