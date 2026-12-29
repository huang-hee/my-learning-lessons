"""配图：作品样例的架构图：断线不丢事件的流式网关。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = LessonDiagram("断线不丢事件的流式网关", "事件只存一份，每条连接只记自己发到第几条", scheme="macaron")
t = d.t
d.group(300, 110, 480, 420, "网关进程（Node，127.0.0.1）", fill=t.soft, label_size=17)
a = d.box(40, 170, 170, 90, "浏览器 A", "断线重连", role="peach")
b = d.box(40, 400, 170, 90, "浏览器 B", "连着，但不读", role="peach")
pa = d.box(320, 170, 180, 90, "A 的连接", "发到第 90 条", role="lav")
pb = d.box(320, 400, 180, 90, "B 的连接", "停在第 3 条", role="lav")
log = d.box(590, 270, 170, 120, "事件日志", "只留最近\n1000 条", role="mint", shape="cyl")
agent = d.box(890, 285, 170, 90, "Agent", "每一步产生\n一条事件", role="apricot")
d.edge(agent, log, "追加", src="L", dst="R")
d.edge(a, pa, "?after=90", src="R", dst="L")
d.edge(pb, b, "写不动就停", src="L", dst="R", dashed=True)
d.edge(log, pa, "第 91 条起", src="T", dst="R")
d.edge(log, pb, "要的已清掉：断开", src="B", dst="R", dashed=True)
d.legend(40, 560, [("peach", "用户"), ("lav", "每条连接一个位置"), ("mint", "数据只在这里"), ("apricot", "事件的来源")])
d.footer(40, 595, "读图：B 停得再久，也只是一个数字。进程里不会为它多存一条事件。")
export(d, NAME)
