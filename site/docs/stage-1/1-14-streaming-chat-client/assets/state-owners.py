"""配图：每一份状态放在哪里，刷新页面以后从哪里回来。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "state-owners")

d = LessonDiagram("状态放在哪里", "刷新页面时，页面内存里的东西全部清空；能回来的，都要有一份在服务端或者浏览器存储里", scheme="macaron")

GW, BW, BH = 460, 420, 66
LX, RX = 30, 520


def column(x, y, title, items):
    h = 56 + len(items) * (BH + 14)
    d.group(x, y, GW, h, title, label_size=16)
    for index, (name, sub, role) in enumerate(items):
        d.box(x + 20, y + 44 + index * (BH + 14), BW, BH, name, sub, role=role, size=17)
    return y + h


y1 = column(LX, 110, "Agent 服务的数据库（2.19）", [
    ("会话消息", "GET …/messages：刷新后历史从这里读", "ok"),
    ("任务事件", "GET …/events：最后一个任务从头重放", "ok"),
    ("任务状态、等待确认的调用", "以服务端为准，事件流把它带回来", "ok"),
])
y2 = column(RX, 110, "sessionStorage（浏览器，同一标签页）", [
    ("会话 id", "刷新后还在；会话不存在（404）时清掉", "key"),
])
y3 = column(LX, y1 + 30, "useRunEvents 的内存（1.11）", [
    ("RunState", "文字、工具调用、timeline、lastSeq：重放事件算回来", "ok"),
    ("连接状态", "重新连接，从 connecting 开始", "ok"),
])
y4 = column(RX, y2 + 30, "页面内存（这一节）", [
    ("turns 和冻结的 final", "变成「历史消息 + 最后一轮」两部分", "ok"),
    ("幂等键", "丢了也没事：刷新前建好的任务会出现在消息里", "apricot"),
    ("改到一半的参数", "ToolCard 自己的 state，刷新就没了", "apricot"),
    ("提交中的标记、焦点", "useRunTools、浏览器各管一份，刷新就没了", "apricot"),
])

y = max(y3, y4) + 30
y = d.panel(30, y, 950, "怎么分", [
    "能重新得到的（绿）不用存：存了还要处理和服务端不一致。只存找到它们的钥匙：会话 id（蓝）。",
    "补不回来的（橙）要判断丢了行不行：改到一半的参数丢了，用户重新改一次；如果不能接受，就要存进 sessionStorage。",
    "1.11 存的是任务 id；这一节一个会话有多个任务，改存会话 id，最后一个任务的 id 从消息里找。",
])
d.legend(30, y + 24, [("ok", "刷新后能重新得到"), ("key", "存在浏览器里"), ("apricot", "刷新后丢失")])
d.footer(30, y + 60, "读图：上面两块在页面之外，下面两块在页面的内存里；颜色表示刷新以后它去哪了。")

export(d, NAME)
