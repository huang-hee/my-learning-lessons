"""配图：同样连按三个键，三种写法各在什么时候渲染（与 examples/typing-lag.mjs 的 ①②③ 三幕对应）。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=15, sub_size=13, band_size=16)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "render-timeline")

d = Diagram(
    "连按三个键，列表什么时候渲染",
    "每 50 毫秒按一个键，列表渲染一次要 200 毫秒",
    scheme="macaron",
)

X0, PX = 220, 0.95  # 0 毫秒的位置、每毫秒多少像素
END = 650
LEFT, LABEL_W = 40, 160
ROW_H, GAP = 118, 14
TOP = 186


def x(ms):
    return X0 + ms * PX


# 时间轴和按键时刻
d.line(x(0), TOP - 44, x(END), TOP - 44, arrow="block", color=d.t.stroke("ext"), width=1)
for ms in range(0, END, 100):
    d.text(x(ms) - 32, TOP - 72, 64, 20, f"{ms} 毫秒", size=13, color=d.t.muted, align="center")
KEYS = [(0, "r"), (50, "re"), (100, "rea")]
for ms, value in KEYS:
    d.text(x(ms) - 24, TOP - 32, 48, 20, value, size=15, bold=True, color=d.t.stroke("key"), align="center")
rows_bottom = TOP + 3 * ROW_H + 2 * GAP


def ticks(y):
    """每一行顶部标出三次按键的时刻（画在色带之后，免得被盖住）"""
    for ms, _ in KEYS:
        d.line(x(ms), y + 4, x(ms), y + 48, dashed=True, color=d.t.stroke("key"), width=1)


URGENT_W = 10  # 只更新输入框的紧急渲染很短，画成一条细块


def urgent(y):
    ticks(y)
    for ms, _ in KEYS:
        d.box(x(ms) - 1, y + 14, URGENT_W, 30, "", role="key")


def block(y, t0, t1, title, sub=None, role="bad", dashed=False):
    return d.box(x(t0), y + 52, (t1 - t0) * PX - 4, 44, title, sub, role=role, dashed=dashed, size=14)


def note(y, s, color=None):
    d.text(x(150), y + 14, 460, 30, s, size=14, color=color or d.t.text)


# ① 直接用输入值：每次按键都在紧急渲染里把列表渲染完，后面的按键排队
y = TOP
d.band(LEFT, y, x(END) + 20 - LEFT, ROW_H, "① 直接用输入值", label_w=LABEL_W)
ticks(y)
for t0, value in [(0, "r"), (200, "re"), (400, "rea")]:
    block(y, t0, t0 + 200, f"紧急渲染 {value}", "输入框 + 列表", role="bad")
note(y, "按下 rea 之后 500 毫秒，输入框才显示 rea", color=d.t.stroke("bad"))

# ② 防抖：停顿前不渲染列表，定时器到点后一次渲染完，渲染期间同样不能打断
y += ROW_H + GAP
d.band(LEFT, y, x(END) + 20 - LEFT, ROW_H, "② 防抖 300 毫秒", label_w=LABEL_W)
urgent(y)
block(y, 100, 400, "等定时器 300 毫秒", role="apricot", dashed=True)
block(y, 400, 600, "紧急渲染 rea", "这期间按键也要排队", role="bad")

# ③ 延后值：紧急渲染只更新输入框，列表在后台渲染，新的按键把它打断，空闲时一次追上
y += ROW_H + GAP
d.band(LEFT, y, x(END) + 20 - LEFT, ROW_H, "③ 延后值", label_w=LABEL_W)
urgent(y)
block(y, 6, 50, "r", "丢弃", role="pending")
block(y, 56, 100, "re", "丢弃", role="pending")
block(y, 106, 306, "后台渲染 rea", "按键随时插进来", role="mint")
d.text(x(316), y + 52, 280, 44, "按下 rea 后约 200 毫秒\n列表追上，输入框一直不等", size=14)

y = rows_bottom + 28
d.legend(
    LEFT,
    y,
    [
        ("key", "紧急渲染：只更新输入框"),
        ("bad", "紧急渲染：带上整个列表"),
        ("mint", "后台渲染"),
    ],
    gap=20,
)
d.legend(LEFT, y + 28, [("pending", "被新按键打断、丢弃的后台渲染"), ("apricot", "防抖等待")], gap=20)
FOOTER = "读图：横向是时间，蓝色竖虚线是三次按键；红块期间主线程被占住，按键只能排队。"
d.footer(LEFT, y + 62, FOOTER)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
