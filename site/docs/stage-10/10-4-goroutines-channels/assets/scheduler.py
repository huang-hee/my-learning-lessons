"""配图：goroutine（G）、线程（M）、执行名额（P）的关系，解释为什么能开十万个 goroutine。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=14, edge_label_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "scheduler")

d = Diagram("十万个 goroutine，几个线程", "G 是 goroutine，M 是操作系统线程，P 是执行名额，和 CPU 核心一样多", scheme="macaron")


def small(x, y, name, role="lav"):
    return d.box(x, y, 52, 40, name, role=role, size=15)


# 两个 P，各带一个 M 和一条队列
queues = []
running = []
for i, (x, now, waiting) in enumerate([(40, "G1", ["G4", "G5", "G6"]), (290, "G2", ["G7", "G8"])]):
    d.group(x, 110, 230, 290, f"P{i}", label_size=16)
    running.append(d.box(x + 20, 146, 190, 74, f"M{i} 正在执行 {now}", "一个线程", role="key", sub_color=d.t.bg))
    queues.append(d.box(x + 20, 290, 190, 90, "", role="white"))
    d.text(x + 32, 296, 170, 22, "排队，轮到就执行", size=14, color=d.t.muted)
    for k, name in enumerate(waiting):
        small(x + 28 + k * 60, 328, name)
    d.edge(queues[i], running[i], "取一个", src="T", dst="B")

# 没有 P 的线程
d.group(540, 110, 210, 290, "没有占用 P", label_size=16)
blocked = d.box(560, 146, 170, 74, "M2 陪着 G3 等", "正在读文件", role="pending")
d.text(560, 236, 170, 140, "G3 卡在系统调用里，\nM2 只能陪着。\n它的 P 已经交给\n别的线程，不耽误\n其他 G。", size=14, color=d.t.text, valign="top")

# 停着等的 G
park = d.box(40, 480, 710, 84, "停着等的 G：其余九万九千多个", "等 channel、等锁、等网络、等定时器。不占线程，只占几 KB 内存", role="mint")
d.edge(running[0], park, src=(0, 0.5), dst=(0.02, 0), points=[(28, 183), (28, 450), (54, 450)])
d.edge(park, queues[0], src=(0.16197, 0), dst="B")
d.edge(park, queues[1], src=(0.51408, 0), dst="B")
d.text(62, 412, 90, 40, "要等了，\n让出线程", size=14)
d.text(168, 430, 150, 22, "等到了，重新排队", size=14)
d.text(418, 430, 150, 22, "等到了，重新排队", size=14)

d.text(40, 584, 710, 24, "读图：同一时刻真正在执行的只有 G1 和 G2，其他的要么排队，要么停着。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
