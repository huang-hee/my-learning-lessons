"""配图：同样 8 个请求、最多同时 3 个，分批执行和「工人领任务」各要多久。

数据与 pnpm lesson demo 1.2 第 ① 幕一致：8 个请求分别耗时 0.5、0.2、0.4、0.3、0.2、0.5、0.3、0.2 秒。
依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=13)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "pool-workers")

DELAYS = [0.5, 0.2, 0.4, 0.3, 0.2, 0.5, 0.3, 0.2]
LIMIT = 3


def batches(delays, limit):
    """Promise.all 分批：每批 limit 个一起开始，整批最慢的那个结束后才开始下一批。"""
    plan, start = [], 0.0
    for first in range(0, len(delays), limit):
        group = delays[first : first + limit]
        for slot, delay in enumerate(group):
            plan.append((start, round(start + delay, 2), slot))
        start = round(start + max(group), 2)
    return plan


def workers(delays, limit):
    """工人领任务：哪个位置先空出来，下一个任务就排到哪里。"""
    free = [(0.0, slot) for slot in range(limit)]
    plan = []
    for delay in delays:
        free.sort()
        start, slot = free.pop(0)
        plan.append((start, round(start + delay, 2), slot))
        free.append((round(start + delay, 2), slot))
    return plan


d = Diagram("分批执行 vs 有空位就补上", "同样 8 个请求、最多同时 3 个：分批时快的请求要等整批最慢的那个", scheme="macaron")

X0, PX = 180, 560  # 时间轴起点 x、每秒像素
END = 1.4
LANE, GAP = 50, 12
SLOT_ROLES = ["lav", "peach", "mint"]


def tx(seconds):
    return X0 + seconds * PX


AX_Y = 150
for tick in range(0, int(END * 10) + 1):
    x = tx(tick / 10)
    d.line(x, AX_Y, x, AX_Y + 6, color=d.t.stroke("ext"), width=1)
    if tick % 2 == 0:
        d.text(x - 30, AX_Y - 28, 60, 22, f"{tick / 10:.1f}s", size=15, color=d.t.muted, align="center")
d.line(X0, AX_Y + 6, tx(END), AX_Y + 6, color=d.t.stroke("ext"), width=1)

rows = [("Promise.all\n每批 3 个", batches(DELAYS, LIMIT)), ("工人领任务\n最多同时 3 个", workers(DELAYS, LIMIT))]
y = AX_Y + 30
for label, plan in rows:
    height = LIMIT * LANE + 2 * GAP
    d.band(20, y, tx(END) + 30 - 20, height, label, None, label_w=150)
    for index, (start, end, slot) in enumerate(plan):
        d.box(tx(start), y + GAP + slot * LANE + 4, (end - start) * PX - 6, LANE - 8, f"#{index + 1}", role=SLOT_ROLES[slot])
    total = max(end for _, end, _ in plan)
    d.line(tx(total), y, tx(total), y + height, color=d.t.primary, width=2, dashed=True)
    d.text(tx(total) + 8, y + 8, 90, 44, f"{total:.1f} 秒\n全部完成", size=15, bold=True, color=d.t.primary)
    y += height + 30

# 图例：drawio_kit 的 legend 字号固定 12，缩到正文宽度后太小，这里用大字号自己画
for index, role in enumerate(SLOT_ROLES):
    d.box(20 + index * 160, y + 4, 34, 24, "", role=role)
    d.text(62 + index * 160, y, 100, 32, f"位置 {index + 1}", size=18)
d.text(20, y + 34, 1000, 48, "读图：上面每批都要等最慢的请求（#1、#6）结束，位置空着也不补；下面一个请求结束，下一个马上补上，1.0 秒完成。", size=15, color=d.t.muted, valign="top")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
