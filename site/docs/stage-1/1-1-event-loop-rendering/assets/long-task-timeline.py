"""配图：同样 100 毫秒的计算，一次算完和每 10 毫秒让出一次，画帧时机和按键处理有什么不同。

按 60Hz 显示器画：每 16.7 毫秒一次画帧时机。下面一行按「算 10 毫秒、让出、事件循环处理排着的事件和画帧」排出来，
让出本身的等待（浏览器里 setTimeout 至少 4 毫秒）也画进去。
依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=22, sub_size=18, band_size=22, title_size=30, subtitle_size=20)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "long-task-timeline")

FRAME = 1000 / 60
END = 150  # 时间轴画到 150 毫秒
KEY_AT = 2  # 2 毫秒时用户按了一个键
X0, PX = 190, 4.8  # 时间轴起点 x、每毫秒像素


def tx(ms: float) -> float:
    return X0 + ms * PX


d = Diagram("长任务挡住渲染", "同样 100 毫秒的计算，按键和画帧什么时候轮到（60Hz 显示器）", scheme="macaron")

AX_Y = 150
for tick in range(0, END + 1, 10):
    d.line(tx(tick), AX_Y, tx(tick), AX_Y + 6, color=d.t.stroke("ext"), width=1)
    if tick % 50 == 0:
        d.text(tx(tick) - 60, AX_Y - 36, 120, 30, f"{tick} 毫秒", size=22, color=d.t.muted, align="center")
d.line(tx(0), AX_Y + 6, tx(END), AX_Y + 6, color=d.t.stroke("ext"), width=1)

ROW1, ROW2, ROW_H = 200, 360, 120
d.band(20, ROW1, tx(END) + 20 - 20, ROW_H, "一次算完", None, label_w=150)
d.band(20, ROW2, tx(END) + 20 - 20, ROW_H, "每 10 毫秒\n让出一次", None, label_w=150)
# 每 16.7 毫秒一次的画帧时机：竖虚线贯穿两行（画在分层带之后、色块之前）
frame_ticks = [k * FRAME for k in range(1, int(END / FRAME) + 1)]
for t in frame_ticks:
    d.line(tx(t), AX_Y + 6, tx(t), ROW2 + ROW_H, width=1, dashed=True)


# ---- 第一行：一个 100 毫秒的长任务 ----
TASK_Y, TASK_H = ROW1 + 44, 56
d.box(tx(0), TASK_Y, 100 * PX, TASK_H, "长任务：100 毫秒", role="lav")
for t in frame_ticks:
    if t < 100:
        d.text(tx(t) - 16, ROW1 + 6, 32, 32, "✗", size=26, bold=True, color=d.t.font("bad"), align="center")
d.box(tx(100), TASK_Y, 5 * PX, TASK_H, "键", role="peach", size=18)
d.box(tx(105), TASK_Y, 5 * PX, TASK_H, "帧", role="mint", size=18)

# ---- 第二行：算 10 毫秒，让出；让出期间先处理按键，到了画帧时机就画一帧 ----
t, done, key_done, next_frame = 0.0, 0, False, 0
while done < 100:
    d.box(tx(t), TASK_Y + ROW2 - ROW1, 10 * PX, TASK_H, "", role="lav")
    t += 10
    done += 10
    gap_end = t + 4  # 让出：浏览器里嵌套的 setTimeout 至少等 4 毫秒
    if not key_done:
        d.box(tx(t), TASK_Y + ROW2 - ROW1, 2 * PX, TASK_H, "", role="peach")
        key_done = True
        t += 2
    while next_frame < len(frame_ticks) and frame_ticks[next_frame] <= t:
        next_frame += 1
        d.box(tx(t), TASK_Y + ROW2 - ROW1, 2 * PX, TASK_H, "", role="mint")
        t += 2
    t = max(t, gap_end)

# 按键发生的时刻
for row in (ROW1, ROW2):
    d.line(tx(KEY_AT), row + 6, tx(KEY_AT), row + 42, color=d.t.font("peach"), width=3, arrow="block")
d.text(tx(KEY_AT) - 20, ROW1 - 36, 130, 30, "按键到达", size=20, color=d.t.font("peach"))

bottom = ROW2 + ROW_H
# 图例：drawio_kit 的 legend 字号固定 12，缩到正文宽度后太小，这里用大字号自己画
LEGEND = [("lav", "计算"), ("peach", "处理按键"), ("mint", "画一帧")]
lx = 20
for role, label in LEGEND:
    d.box(lx, bottom + 30, 34, 24, "", role=role)
    d.text(lx + 42, bottom + 26, 120, 32, label, size=20)
    lx += 42 + 20 * len(label) + 40
d.line(lx, bottom + 42, lx + 46, bottom + 42, width=2, dashed=True)
d.text(lx + 54, bottom + 26, 140, 32, "画帧时机", size=20)
d.text(20, bottom + 74, 860, 32, "✗ 错过的画帧时机：主线程正被长任务占着", size=20, color=d.t.font("bad"))
d.text(
    20,
    bottom + 116,
    860,
    64,
    "读图：一次算完时，按键等了约 100 毫秒，5 次画帧时机全部错过；切开后按键在第一段结束时就处理，每个画帧时机过后的下一个空当都画出一帧，总用时变长。",
    size=18,
    color=d.t.muted,
    valign="top",
)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
