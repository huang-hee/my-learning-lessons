"""配图：画布编辑器参考答案的组件和数据流。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = LessonDiagram("画布编辑器：组件和数据流", "和参考答案的 components、flows 一一对应", scheme="macaron")
t = d.t
d.group(40, 110, 640, 570, "浏览器", fill=t.soft, label_size=17)
d.group(800, 110, 270, 570, "服务端", fill=t.soft, label_size=17)
page = d.box(60, 160, 220, 84, "page", "写：打开哪张图、哪次运行", role="white")
editor = d.box(60, 350, 220, 84, "editor", "写：草稿、历史、选区、视口", role="apricot")
canvas = d.box(60, 560, 220, 84, "canvas", "只画，不存图", role="white")
saver = d.box(440, 350, 220, 84, "saver", "攒改动、处理冲突", role="apricot")
proj = d.box(440, 560, 220, 84, "projection", "写：节点状态", role="lav")
graphs = d.box(820, 350, 200, 84, "graphs", "写：已保存的图", role="mint")
runs = d.box(820, 560, 200, 84, "runs", "写：运行事件", role="key")

d.edge(page, editor, "打开哪张图", src="B", dst="T")
d.edge(editor, canvas, "草稿、选区、视口", src="B", dst="T")
d.edge(editor, saver, "草稿", src="RT", dst="LT")
d.edge(saver, editor, "已保存的图", src="LB", dst="RB", dashed=True)
d.edge(saver, graphs, "草稿", src="RT", dst="LT")
d.edge(graphs, saver, "已保存的图", src="LB", dst="RB", dashed=True)
d.edge(graphs, runs, "那一版图", src="B", dst="T")
d.edge(runs, proj, "运行事件", src="L", dst="R", dashed=True)
d.edge(proj, canvas, "节点状态", src="L", dst="R", dashed=True)
d.edge(page, runs, "看哪次运行", src="R", dst="R", points=[(1046, 202), (1046, 602)])
d.legend(40, 705, [("apricot", "正在编辑的图"), ("mint", "已保存的图"), ("key", "事件的写入者"), ("lav", "由事件算出来")])
d.footer(40, 740, "读图：保存走中间一行，运行状态走下面一行，两行只在 canvas 汇合。")
export(d, NAME)
