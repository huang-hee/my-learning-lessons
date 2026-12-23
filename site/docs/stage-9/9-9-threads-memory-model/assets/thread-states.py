"""配图：Java 线程的六种状态，以及每种状态怎么进、怎么出。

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
NAME = os.path.join(HERE, "thread-states")

d = Diagram("线程的六种状态", "getState 看到的就是这六个名字", scheme="macaron")

new = d.box(40, 120, 130, 64, "NEW", "还没有 start", role="peach")
run = d.box(270, 110, 250, 84, "RUNNABLE", "正在执行，或在等 CPU 轮到它", role="key", sub_color=d.t.bg)
end = d.box(630, 120, 150, 64, "TERMINATED", "run 已经结束", role="peach")
blocked = d.box(40, 390, 200, 76, "BLOCKED", "在等 synchronized 的锁", role="lav")
waiting = d.box(295, 390, 200, 76, "WAITING", "一直等，没有期限", role="mint")
timed = d.box(580, 390, 200, 76, "TIMED_WAITING", "等到期限为止", role="mint")

d.edge(new, run, "start()", src="R", dst="L")
d.edge(run, end, "run 结束", src="R", dst="L")
d.edge(run, blocked, "锁在别人手里", src=(0.1, 1), dst=(0.25, 0), points=[(295, 250), (90, 250)], label_offset=-0.21)
d.edge(blocked, run, "拿到锁", src=(0.75, 0), dst=(0.2, 1), points=[(190, 330), (320, 330)], label_offset=-0.23)
d.edge(run, waiting, "wait、join", src=(0.46, 1), dst=(0.45, 0), label_offset=-0.35)
d.edge(waiting, run, "被叫醒", src=(0.74, 0), dst=(0.692, 1), label_offset=0.1)
d.edge(run, timed, "sleep、带期限的 wait", src=(0.9, 1), dst=(0.7, 0), points=[(495, 250), (720, 250)], label_offset=-0.2)
d.edge(timed, run, "到时间或被叫醒", src=(0.25, 0), dst=(0.8, 1), points=[(630, 330), (470, 330)], label_offset=-0.21)
d.footer(40, 490, "读图：wait 被叫醒的线程要先抢回锁，锁在别人手里时会先经过 BLOCKED。", w=720)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
