"""配图：线程池 4 个线程，8 个哈希同时到达，10 毫秒后来了一次读文件。不限流和限流 2 个时，读文件各等多久。

按每个哈希 100 毫秒、读文件 5 毫秒画，线程池按先来先做取任务。
依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import SMALL, LessonDiagram, export

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "threadpool-timeline")

HASH, FILE, FILE_AT = 100, 5, 10
END = 420
X0, PX = 190, 1.85
LANE = 46


def tx(ms: float) -> float:
    return X0 + ms * PX


d = LessonDiagram(
    "线程池被占满时，读一个小文件要等多久",
    "线程池 4 个线程，8 个哈希（各 100 毫秒）同时到达，10 毫秒时来了一次读文件",
    scheme="macaron",
)

AX_Y = 150
for tick in range(0, END + 1, 50):
    d.line(tx(tick), AX_Y, tx(tick), AX_Y + 6, color=d.t.stroke("ext"), width=1)
    if tick % 100 == 0:
        d.text(tx(tick) - 60, AX_Y - 32, 120, 26, f"{tick} 毫秒", size=SMALL, color=d.t.muted, align="center")
d.line(tx(0), AX_Y + 6, tx(END), AX_Y + 6, color=d.t.stroke("ext"), width=1)


def row(y: float, label: str, lanes):
    h = 4 * LANE + 20
    d.band(20, y, tx(END) + 10 - 20, h, label, None, label_w=150)
    for lane, items in enumerate(lanes):
        ly = y + 10 + lane * LANE
        d.text(X0 - 30, ly, 30, LANE, f"{lane + 1}", size=SMALL, color=d.t.muted, align="center")
        for start, end, name, role in items:
            d.box(tx(start), ly + 5, (end - start) * PX - 3, LANE - 10, name, role=role, size=SMALL)
    return y + h


# 不限流：8 个哈希都进了线程池的队列，读文件排在第 9 个
lanes_a = [[(0, 100, "#1", "lav"), (100, 200, "#5", "lav")],
           [(0, 100, "#2", "lav"), (100, 200, "#6", "lav")],
           [(0, 100, "#3", "lav"), (100, 200, "#7", "lav")],
           [(0, 100, "#4", "lav"), (100, 200, "#8", "lav"), (200, 200 + FILE, "", "peach")]]
# 限流 2 个：线程 1、2 轮流算哈希，读文件到达时线程 3 空着
lanes_b = [[(0, 100, "#1", "lav"), (100, 200, "#3", "lav"), (200, 300, "#5", "lav"), (300, 400, "#7", "lav")],
           [(0, 100, "#2", "lav"), (100, 200, "#4", "lav"), (200, 300, "#6", "lav"), (300, 400, "#8", "lav")],
           [(FILE_AT, FILE_AT + FILE, "", "peach")],
           []]

y1 = AX_Y + 24
y2 = row(y1, "不限流\n线程 1～4", lanes_a) + 26
bottom = row(y2, "哈希最多 2 个\n线程 1～4", lanes_b)

for y, done, lane in ((y1, 200 + FILE, 3), (y2, FILE_AT + FILE, 2)):
    d.line(tx(FILE_AT), y + 2, tx(FILE_AT), y + 4 * LANE + 18, color=d.t.font("peach"), width=2, dashed=True)
    d.text(tx(FILE_AT) + 6, y - 22, 150, 22, "读文件到达", size=SMALL, color=d.t.font("peach"))
    d.text(tx(done) + 14, y + lane * LANE + 10, 260, LANE, f"从到达到读完 {done - FILE_AT} 毫秒", size=SMALL, bold=True, color=d.t.font("peach"))

d.legend(20, bottom + 24, [("lav", "哈希"), ("peach", "读文件")])
d.footer(
    20,
    bottom + 60,
    "读图：不限流时 4 个线程全被哈希占着，读文件排在 #5～#8 后面，约 200 毫秒才读完；哈希限成 2 个，读文件到达时有空线程，几毫秒就读完，哈希总用时变长。",
    w=tx(END),
)

export(d, NAME)
