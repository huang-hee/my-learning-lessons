"""配图：工作台的组件、写入者和数据流。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = LessonDiagram("工作台的组件和数据流", "每份数据只有一个组件能写，其余的只读", scheme="macaron")
t = d.t
d.group(40, 110, 560, 640, "浏览器", fill=t.soft, label_size=17)
d.group(760, 110, 280, 640, "服务端", fill=t.soft, label_size=17)

chat = d.box(60, 160, 200, 80, "对话面板", "画回答和确认卡", role="white")
proj = d.box(380, 160, 200, 80, "projection", "写：回答、工具状态", role="lav")
gate = d.box(380, 300, 200, 80, "gateway", "写：连接状态\n收到的序号", role="lav")
edit = d.box(60, 440, 200, 80, "草稿编辑器", "写：本机的改动", role="apricot")
save = d.box(380, 440, 200, 80, "保存器", "攒改动、比较三份", role="apricot")
src = d.box(60, 620, 200, 80, "出处面板", "写：打开的是哪段", role="white")
query = d.box(380, 620, 200, 80, "查询缓存", "键：库+文档+版本", role="mint")

runs = d.box(800, 290, 200, 100, "任务服务", "写：事件、结论", role="key")
drafts = d.box(800, 430, 200, 100, "草稿服务", "写：已保存的版本", role="mint")
docs = d.box(800, 610, 200, 100, "制度原文", "每次都检查权限", role="mint")

d.edge(proj, chat, "可见内容", src="L", dst="R")
d.edge(gate, proj, "按序号的事件", src="T", dst="B")
d.edge(runs, gate, "SSE", src=(0, 0.7), dst=(1, 0.75), dashed=True)
d.edge(chat, gate, "发起、取消、决定", src="B", dst="L", points=[(160, 340)])
d.edge(gate, runs, "POST", src="RT", dst=(0, 0.3))
d.edge(edit, save, "改动", src="R", dst="L")
d.edge(save, drafts, "带版本保存", src="RT", dst=(0, 0.3))
d.edge(drafts, save, "新版本", src=(0, 0.7), dst=(1, 0.75), dashed=True)
d.edge(src, query, "要哪一段", src="R", dst="L")
d.edge(query, docs, "读原文", src="R", dst="L")
d.edge(chat, edit, "点「采用」", src=(0.2, 1), dst=(0.2, 0), dashed=True)

d.legend(40, 775, [("lav", "由事件算出来"), ("apricot", "本机草稿"), ("mint", "服务端的事实"), ("key", "事件的唯一写入者")])
d.footer(40, 810, "读图：对话和草稿之间只有「采用」这一条线，回答再怎么刷新，也不会改到正在编辑的内容。")
export(d, NAME)
