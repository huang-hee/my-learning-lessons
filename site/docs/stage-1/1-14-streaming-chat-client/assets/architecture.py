"""配图：对话客户端的组件和数据流。蓝色是这一节写的部分，其余来自前面各节。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "architecture")

d = LessonDiagram("对话客户端的组成", "这一节写把前面各节接起来的部分：useChat、buildTimeline 和页面", scheme="macaron")

BW = 940
d.band(30, 110, BW, 150, "页面", "App.tsx", label_w=110)
d.band(30, 280, BW, 150, "Hook", "状态与请求", label_w=110)
d.band(30, 450, BW, 120, "纯函数", "可以单测", label_w=110)
d.band(30, 590, BW, 110, "外部", "服务", label_w=110)

H = 64
composer = d.box(150, 150, 160, H, "Composer", "输入、发送、停止", role="key")
vlist = d.box(350, 150, 160, H, "VirtualList", "1.12，第 3 步扩展", role="lav")
item = d.box(550, 150, 170, H, "ChatItemView", "按 kind 渲染一项", role="key")
md = d.box(760, 125, 200, 52, "StreamingMarkdown", "1.8", role="lav", size=15)
card = d.box(760, 192, 200, 52, "ToolCard", "1.10", role="lav", size=15)

core = d.box(150, 320, 170, H, "useChat", "调用右边两个 Hook", role="key")
events = d.box(550, 320, 170, H, "useRunEvents", "1.11：续传、重连", role="lav")
tools = d.box(760, 320, 200, H, "useRunTools", "1.10：提交确认", role="lav")

timeline = d.box(350, 478, 160, H, "buildTimeline", "历史 + 各轮 → 一列", role="key")
reduce = d.box(550, 478, 130, H, "reduceRun", "1.9 + 第 2 步", role="lav")

server = d.box(150, 615, 810, 64, "Agent 服务（2.19 的参考实现）",
               "POST /v1/runs · GET …/events · GET …/messages · …/approvals/… · …/cancel", role="ext", size=16)

d.edge(composer, core, "① send", src="B", dst="T")
d.edge(core, server, "② 发起任务、读历史", src=(0.3, 1), dst=(51 / 810, 0), label_offset=0.3)
d.edge(core, timeline, "④", src=(0.8, 1), dst="L", points=[(286, 510)])
d.edge(timeline, vlist, "⑤ ChatItem[]", src="T", dst="B", label_offset=0.35)
d.edge(vlist, item, "", src="R", dst="L")
d.edge(item, md, "", src="R", dst="L", points=[(740, 182), (740, 151)])
d.edge(item, card, "", src="R", dst="L", points=[(740, 182), (740, 218)])
d.edge(server, events, "③ 事件流", src=(553 / 810, 0), dst=(0.9, 1), label_offset=0.1)
d.edge(events, reduce, "", src=(0.3, 1), dst=(0.39, 0))
d.edge(card, tools, "⑥ 批准、拒绝", src="B", dst="T")
d.edge(tools, server, "", src="B", dst=(710 / 810, 0))

y = d.panel(30, 730, BW, "数据怎么走", [
    "①② 点发送：useChat 先把消息放进 turns，再带幂等键请求 POST /v1/runs；会话 id 记进 sessionStorage。",
    "③ useRunEvents 订阅最后一轮的事件流，交给 reduceRun 算出 RunState；断线、重复、缺口都在这一层处理完。",
    "④⑤ 每次渲染，buildTimeline 把历史消息、各轮的用户消息和任务状态（history、turns、run）排成一列，交给虚拟列表。",
    "⑥ 卡片上的决定经 useRunTools 发出；卡片显示什么，仍以事件流带回来的状态为准。",
])
d.legend(30, y + 24, [("key", "这一节写的"), ("lav", "前面各节的成果"), ("ext", "外部"), ("edge", "调用、数据")])
d.footer(30, y + 60, "读图：自上而下是调用方向；编号是一次对话里数据经过的顺序。")

export(d, NAME)
