"""配图：自己电脑上的目录和别人克隆下来的目录差在哪。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = LessonDiagram("别人拿到的，比你电脑上的少", "判题只在右边这份副本里运行你的命令", scheme="macaron")
t = d.t
d.group(40, 110, 420, 460, "你的电脑", fill=t.soft, label_size=17)
d.group(600, 110, 420, 460, "别人克隆下来的", fill=t.soft, label_size=17)
rows = [
    ("src/、verify/、docs/", "会提交", "mint"),
    (".env", "写在 .gitignore 里", "bad"),
    ("node_modules/", "按 package.json 重新装", "apricot"),
    ("/Users/xiaolin/code/…", "只有你有这个路径", "bad"),
]
for i, (name, note, role) in enumerate(rows):
    y = 160 + i * 100
    left = d.box(60, y, 380, 80, name, note, role=role)
    if role == "mint":
        right = d.box(620, y, 380, 80, name, "原样都在", role="mint")
    elif role == "apricot":
        right = d.box(620, y, 380, 80, name, "判题链接到你装好的那份", role="apricot")
    else:
        right = d.box(620, y, 380, 80, "没有", "命令用到它就会报错", role="white")
    d.edge(left, right, "", src="R", dst="L", dashed=role == "bad")
d.footer(40, 600, "读图：两行虚线就是「在我电脑上好好的」最常见的两个原因。")
export(d, NAME)
