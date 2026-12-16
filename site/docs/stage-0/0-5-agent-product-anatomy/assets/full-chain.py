"""配图：一个 Agent 产品的全链路。编号按本节录下的那次任务（保存笔记、批准、断线重连）的先后。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=14, edge_label_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "full-chain")

d = Diagram("一个 Agent 产品的全链路", "一次「保存笔记」的任务经过哪些环节，编号是先后顺序", scheme="macaron")

d.group(250, 130, 210, 170, "浏览器")
d.group(500, 130, 480, 410, "你的服务端")
d.group(1020, 130, 200, 170, "外部服务", dashed=True)

user = d.box(40, 190, 130, 76, "用户", role="peach")
web = d.box(270, 190, 170, 76, "界面", "第 1、5 阶段", role="lav")
agent = d.box(600, 190, 220, 76, "Agent 服务", "第 2、3 阶段", role="key")
model = d.box(1040, 190, 160, 76, "模型服务", "第 4 阶段", role="ext")
store = d.box(520, 430, 190, 86, "数据库", "事件、消息", role="mint", shape="cyl")
tools = d.box(780, 430, 180, 76, "工具", "save_note 等", role="apricot")

d.edge(user, web, "1 提问", src="RT", dst="LT")
d.edge(web, user, "7 确认卡片", src="LB", dst="RB", dashed=True)
d.edge(web, agent, "2 发起任务", src="RT", dst="LT")
d.edge(agent, web, "6 推送事件", src="LB", dst="RB", dashed=True)
d.edge(agent, model, "3 请求模型", src="RT", dst="LT", label_offset=-0.25)
d.edge(model, agent, "4 调用 save_note", src="LB", dst="RB", dashed=True, label_offset=0.25)
d.edge(agent, store, "5 先写入", src="BL", dst="T", points=[(655, 350), (615, 350)])
d.edge(store, agent, "10 补发", src="R", dst=(0.6, 1), dashed=True, points=[(732, 473)])
d.edge(agent, tools, "8 执行", src="BR", dst="T", start_arrow="block", points=[(765, 350), (870, 350)])

STEPS = [
    "1 用户在界面上提问。2 界面把问题交给 Agent 服务，发起任务。",
    "3 服务带上对话记录和可用的工具请求模型。4 模型回复：要调用 save_note，参数是什么。",
    "5 服务把每个事件先写入数据库，6 再推送给界面。",
    "7 界面显示确认卡片；用户批准后，界面把决定交给服务。",
    "8 服务执行工具、拿回结果，再请求一次模型（回到 3）。",
    "9 生成回复期间界面断线，服务照常执行、写入事件。",
    "10 界面重连时带上最后一个序号，服务从数据库读出没收到的事件补发。",
]
# 说明面板的字号要和节点一样大，缩到正文栏宽度后才看得清
fill, stroke, _ = d.t.roles["note"]
PANEL_H = 50 + len(STEPS) * 30
d.vertex("", f"rounded=1;arcSize=8;absoluteArcSize=1;fillColor={fill};strokeColor={stroke};", 40, 580, 1180, PANEL_H)
body = "<b>按先后</b>" + "".join(f'<div style="margin-top:8px">{line}</div>' for line in STEPS)
d.vertex(
    body,
    f"text;html=1;whiteSpace=wrap;align=left;verticalAlign=top;fontSize=16;fontColor={d.t.text};spacing=0;",
    60, 596, 1140, PANEL_H - 24,
)
y = 580 + PANEL_H
d.legend(
    40,
    y + 24,
    [
        ("key", "这套课程的核心"),
        ("edge", "请求、提交"),
        ("edge-dashed", "返回、推送"),
        ("ext", "外部服务"),
    ],
)
d.footer(40, y + 56, "读图：浏览器只和 Agent 服务通信；模型只说要调用什么，执行工具的是服务；数据库是补发的唯一来源。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
