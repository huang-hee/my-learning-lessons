"""配图：企业知识库问答参考答案的组件和步骤。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = LessonDiagram("企业知识库问答：组件和八个步骤", "和参考答案的 components、pipeline 对应，圆圈是步骤", scheme="macaron")
t = d.t
web = d.box(60, 130, 190, 84, "web", "提问、看进度", role="white")
api = d.box(400, 130, 220, 84, "api", "① 认人　② 排队\n③ 定版本", role="lav")
ans = d.box(400, 340, 220, 130, "answerer", "④ 找候选　⑥ 回读原文\n⑦ 核对　⑧ 给用户看", role="key")
model = d.box(820, 280, 200, 84, "model", "⑤ 只写草稿", role="apricot")
index = d.box(820, 420, 200, 84, "index", "候选段落", role="mint", shape="cyl")
src = d.box(820, 560, 200, 84, "sources", "制度原文和版本", role="mint", shape="cyl")
todo = d.box(400, 610, 220, 84, "todos", "一个问题最多一条", role="mint", shape="cyl")
man = d.box(60, 610, 190, 84, "specialist", "制度专员", role="peach")
d.edge(web, api, "问题", src="R", dst="L")
d.edge(api, ans, "编号、能读的库、版本", src="B", dst="T")
d.edge(ans, web, "进度、核对过的回答", src="L", dst="B", points=[(155, 405)])
d.edge(ans, model, "候选段落", src=(1, 0.12), dst=(0, 0.3), points=[(720, 356), (720, 305)])
d.edge(model, ans, "草稿", src=(0, 0.8), dst=(1, 0.32), points=[(760, 347), (760, 382)], dashed=True)
d.edge(ans, index, "问题、范围", src=(1, 0.7), dst=(0, 0.5), points=[(760, 431), (760, 462)])
d.edge(ans, src, "按这一刻的权限读", src=(1, 0.9), dst=(0, 0.5), points=[(720, 457), (720, 602)])
d.edge(ans, todo, "原因、核对过的内容", src="B", dst="T")
d.edge(todo, man, "待办", src="L", dst="R")
d.legend(60, 725, [("key", "决定能不能答"), ("apricot", "输出只能当资料"), ("mint", "只管存取"), ("peach", "对结论负责")])
d.footer(60, 760, "读图：index 和 sources 把结果原路还给 answerer，图上省略。时间不够的，answerer 在后台接着做。")
export(d, NAME)
