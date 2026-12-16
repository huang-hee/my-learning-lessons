"""配图：一次请求的链路——三个服务里的 span 怎样靠 traceparent 连成一棵树。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import SMALL, LessonDiagram, export

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "trace-tree")

# 时间轴：0～760 毫秒，和第一幕的运行输出差不多
X0, PX, LABEL_W = 230, 1.0, 190


def tx(ms: float) -> float:
    return X0 + ms * PX


d = LessonDiagram(
    "一次请求的链路：一条 trace，三个服务",
    "横轴是时间，每个条是一个 span；同一个 trace 编号把三个服务里的 span 连成一棵树",
    scheme="macaron",
)

ROW, BAR = 46, 32
AX_Y = 120
for tick in range(0, 751, 250):
    d.text(tx(tick) - 50, AX_Y, 100, 24, f"{tick} 毫秒", size=SMALL, color=d.t.muted, align="center")
    d.line(tx(tick), AX_Y + 26, tx(tick), AX_Y + 32, color=d.t.stroke("ext"), width=1)
d.line(tx(0), AX_Y + 32, tx(750), AX_Y + 32, color=d.t.stroke("ext"), width=1)

W = tx(760) - 20


def bar(row_y: float, start: float, length: float, name: str, role: str) -> str:
    return d.box(tx(start), row_y, max(length * PX, 26), BAR, name, role=role, size=SMALL, bold=False, align="left", extra="spacingLeft=8;")


# 上游：网关
Y1 = AX_Y + 50
d.band(20, Y1, W, ROW + 16, "网关", "上游服务", label_w=LABEL_W)
gateway = bar(Y1 + 8, 0, 760, "网关转发请求", "ext")

# 聊天服务
Y2 = Y1 + ROW + 16 + 44
rows = [
    (0, 740, "POST /api/sessions/:id/reply", "lav"),
    (2, 20, "db.loadHistory", "mint"),
    (23, 80, "model.stream（决定调用工具）", "apricot"),
    (104, 314, "tool.search", "peach"),
    (420, 290, "model.stream（生成回答）", "apricot"),
    (712, 22, "db.saveMessage", "mint"),
]
d.band(20, Y2, W, len(rows) * ROW + 16, "聊天服务", "本节写的服务", label_w=LABEL_W)
ids = {}
for i, (start, length, name, role) in enumerate(rows):
    inside = length >= 200
    ids[name] = bar(Y2 + 8 + i * ROW, start, length, name if inside else "", role)
    if not inside and start + length > 600:  # 靠右的短条：名字写在左边
        d.text(tx(start) - 268, Y2 + 8 + i * ROW, 260, BAR, name, size=SMALL, color=d.t.text, align="right")
    elif not inside:
        d.text(tx(start + length) + 8, Y2 + 8 + i * ROW, 300, BAR, name, size=SMALL, color=d.t.text)

# 工具服务
Y3 = Y2 + len(rows) * ROW + 16 + 14
d.band(20, Y3, W, ROW + 16, "工具服务", "下游服务", label_w=LABEL_W)
tool = bar(Y3 + 8, 108, 304, "POST /tools/search", "peach")

# traceparent：网关 → 聊天服务，tool.search → 工具服务
root_y = Y2 + 8
d.line(tx(8), Y1 + 8 + BAR, tx(8), root_y, color=d.t.line, width=2, arrow="block", dashed=True)
d.text(tx(18), Y1 + ROW + 18, 360, 30, "traceparent：00-4bf9…-a1b2…-01", size=SMALL - 2, color=d.t.line)
tool_row_y = Y2 + 8 + 3 * ROW
d.line(tx(112), tool_row_y + BAR, tx(112), Y3 + 8, color=d.t.line, width=2, arrow="block", dashed=True)
d.text(tx(120), Y3 - 34, 300, 30, "traceparent：00-4bf9…-c3d4…-01", size=SMALL - 2, color=d.t.line)

bottom = Y3 + ROW + 16
d.panel(
    20,
    bottom + 20,
    W,
    "怎么读",
    [
        "trace 编号 4bf9… 从网关一路传下来，三个服务的 span 都带着它。",
        "traceparent 的第三段是调用方那个 span 的编号：a1b2… 是网关的 span，c3d4… 是 tool.search。收到的一方把它当成自己的父 span。",
        "聊天服务里，读历史、模型、工具、写消息的父 span 都是 POST 那一条，所以它们缩在它下面。",
        "最长的条就是最慢的一步：这次是 tool.search，而它的时间几乎都花在工具服务里。",
    ],
)
export(d, NAME)
