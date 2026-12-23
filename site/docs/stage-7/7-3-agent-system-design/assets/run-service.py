"""配图：多租户 Agent 运行服务的组件和信任边界。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = LessonDiagram("Agent 运行服务：谁能做决定", "模型只能提出要做什么，能不能做由程序和人决定", scheme="macaron")
t = d.t
d.group(40, 110, 200, 560, "租户的浏览器", fill=t.soft, label_size=17)
d.group(300, 110, 480, 560, "我们的服务（可信）", fill=t.soft, label_size=17)
d.group(900, 110, 220, 560, "外面（不可信）", dashed=True, label_size=17)

page = d.box(60, 170, 160, 80, "页面", "提问、看进度", role="white")
owner = d.box(60, 355, 160, 90, "审批人", "同意或拒绝\n写操作", role="peach")
api = d.box(320, 170, 190, 80, "入口", "认出租户、限流", role="lav")
sched = d.box(570, 170, 190, 80, "调度", "租户轮流分名额", role="lav")
db = d.box(320, 350, 190, 100, "数据库", "运行、事件、确认、用量", role="mint", shape="cyl")
worker = d.box(570, 350, 190, 100, "执行进程", "一步一存，\n检查每次工具调用", role="key")
gate = d.box(570, 540, 190, 90, "工具闸门", "租户的凭据只在这里", role="lav")
model = d.box(920, 350, 180, 100, "模型", "只收到文字，\n只交回文字", role="apricot")
tools = d.box(920, 540, 180, 90, "租户的业务系统", "报销、工单……", role="ext")

d.edge(page, api, "请求", src=(1, 0.3), dst=(0, 0.3))
d.edge(api, sched, "排队", src="R", dst="L")
d.edge(sched, worker, "分到名额", src="B", dst="T")
d.edge(api, db, "先存下来", src="B", dst="T")
d.edge(worker, db, "每一步", src="L", dst="R")
d.edge(worker, model, "上下文", src="RT", dst="LT")
d.edge(model, worker, "想调用的工具", src="LB", dst="RB", dashed=True)
d.edge(worker, gate, "检查过的参数", src="B", dst="T")
d.edge(gate, tools, "执行", src="R", dst="L")
d.edge(owner, api, "决定", src="R", dst=(0, 0.75), points=[(270, 400), (270, 230)])
d.legend(40, 700, [("lav", "程序"), ("key", "推进运行的地方"), ("apricot", "输出只能当建议"), ("peach", "人")])
d.footer(40, 735, "读图：从模型出来的线只回到执行进程。凭据和数据库都在它碰不到的地方。")
export(d, NAME)
