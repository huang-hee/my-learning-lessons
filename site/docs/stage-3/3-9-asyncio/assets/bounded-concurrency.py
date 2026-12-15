"""配图：8 个请求、最多同时 3 个时，每个请求什么时候排队、什么时候执行。

数据取自 pnpm lesson demo 3.9 第 ① 幕：limit=3，8 个请求分别耗时
0.5、0.2、0.4、0.3、0.2、0.5、0.3、0.2 秒。
依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=15, sub_size=13)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "bounded-concurrency")

DELAYS = [0.5, 0.2, 0.4, 0.3, 0.2, 0.5, 0.3, 0.2]
LIMIT = 3


def schedule(delays: list[float], limit: int) -> list[tuple[float, float, int]]:
    """按信号量的规则排出每个请求的 (开始, 结束, 名额编号)：按顺序排队，谁先空出名额谁先补上。"""
    free = [(0.0, slot) for slot in range(limit)]
    plan = []
    for delay in delays:
        free.sort()
        start, slot = free.pop(0)
        end = round(start + delay, 2)
        plan.append((start, end, slot))
        free.append((end, slot))
    return plan


PLAN = schedule(DELAYS, LIMIT)
TOTAL = max(end for _, end, _ in PLAN)

SUBTITLE = "8 个请求同时创建，每个请求什么时候排队、什么时候执行"
d = Diagram("最多同时 3 个请求", SUBTITLE, scheme="macaron")

X0, PX = 200, 700  # 时间轴起点 x、每秒像素
Y0, ROW = 170, 52
SLOT_ROLES = ["lav", "peach", "mint"]


def tx(seconds: float) -> float:
    return X0 + seconds * PX


# 时间刻度
AX_Y = Y0 - 20
for tick in range(int(TOTAL * 10) + 1):
    x = tx(tick / 10)
    d.line(x, AX_Y, x, AX_Y + 6, color=d.t.stroke("ext"), width=1)
    if tick % 2 == 0:
        label = f"{tick / 10:.1f}s"
        d.text(x - 30, AX_Y - 26, 60, 20, label, size=14, color=d.t.muted, align="center")
d.line(X0, AX_Y + 6, tx(TOTAL), AX_Y + 6, color=d.t.stroke("ext"), width=1)

height = len(PLAN) * ROW + 20
d.band(40, Y0, tx(TOTAL) + 160 - 40, height, "8 个\n请求", None, label_w=100)

for index, ((start, _end, slot), delay) in enumerate(zip(PLAN, DELAYS, strict=True)):
    y = Y0 + 10 + index * ROW
    d.text(150, y + 6, 44, 32, f"#{index + 1}", size=15, bold=True, align="left")
    if start > 0:  # 排队：在 async with semaphore 处等名额
        d.box(tx(0), y + 8, start * PX - 6, 28, "等名额", role="pending", size=13, bold=False)
    d.box(tx(start), y + 4, delay * PX - 6, 36, f"{int(delay * 1000)} 毫秒", role=SLOT_ROLES[slot])

# fetch_all 返回的时刻
d.line(tx(TOTAL), AX_Y + 6, tx(TOTAL), Y0 + height, color=d.t.primary, width=2, dashed=True)
d.text(tx(TOTAL) + 10, Y0 + 16, 120, 44, "fetch_all\n返回", size=14, bold=True, color=d.t.primary)

bottom = Y0 + height
d.legend(
    40,
    bottom + 30,
    [
        ("lav", "占用名额 1"),
        ("peach", "占用名额 2"),
        ("mint", "占用名额 3"),
        ("pending", "在 async with semaphore 处排队"),
    ],
)
d.footer(
    40,
    bottom + 62,
    "读图：任一时刻最多 3 条彩色条；一个请求结束，排队的请求马上补上名额。",
)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
