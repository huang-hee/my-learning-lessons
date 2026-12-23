"""配图：对象监视器：入口队列、持有锁的线程、等待队列，以及 wait 和 notifyAll 怎样移动线程。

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
NAME = os.path.join(HERE, "object-monitor")

d = Diagram("一个对象的监视器", "synchronized 排的是左边的队，wait 去的是右边的队", scheme="macaron")

d.group(40, 120, 200, 260, "入口队列", label_size=17)
d.text(54, 156, 170, 24, "BLOCKED", size=15, color=d.t.muted)
entry1 = d.box(60, 186, 160, 56, "writer-2", "想执行 put", role="lav")
entry2 = d.box(60, 262, 160, 56, "reader-3", "刚被叫醒，重新排队", role="lav")

d.group(300, 120, 200, 260, "持有锁的线程", label_size=17)
d.text(314, 156, 170, 24, "最多一个，RUNNABLE", size=15, color=d.t.muted)
owner = d.box(320, 196, 160, 110, "writer-1", "在 synchronized 里改 items，离开时放开锁", role="key", sub_color=d.t.bg)

d.group(560, 120, 200, 260, "等待队列", label_size=17)
d.text(574, 156, 170, 24, "WAITING", size=15, color=d.t.muted)
wait1 = d.box(580, 186, 160, 56, "reader-1", "items 是空的", role="mint")
wait2 = d.box(580, 262, 160, 56, "reader-2", "items 是空的", role="mint")

d.line(220, 214, 320, 214, arrow="block")
d.text(236, 184, 70, 24, "拿到锁", size=14, align="center")
d.line(480, 214, 580, 214, arrow="block")
d.text(486, 164, 88, 44, "wait()\n放开锁", size=14, align="center")

d.edge(wait2, entry2, "notifyAll()：全部挪到入口队列，notify()：只挪一个", src="B", dst="B", points=[(660, 420), (140, 420)])
d.footer(40, 460, "读图：被叫醒的线程不是立刻往下执行，要重新拿到锁；醒来时条件可能又变了，所以写 while。", w=720)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
