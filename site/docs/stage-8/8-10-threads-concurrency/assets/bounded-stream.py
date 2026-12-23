"""配图：有界通道让取数等核对，接收端由 Arc<Mutex<…>> 共用，进度由 Mutex 保护。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=14, edge_label_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "bounded-stream")

d = Diagram("队列满了，取数的一方就等", "sync_channel(4)，两条线程轮流拿锁取一条，核对时已经放开锁", scheme="macaron")

d.box(40, 120, 200, 64, "主线程", "手上的第 7 条等空位", role="peach")
d.text(330, 96, 280, 22, "队列，最多 4 条", size=15, align="center")
for i, n in enumerate((6, 5, 4, 3)):
    d.box(330 + i * 70, 124, 70, 56, f"第 {n} 条", role="sage", shape="square", bold=False)
d.line(240, 152, 330, 152, arrow="block")
d.text(240, 126, 90, 22, "send", size=15, align="center")

d.box(330, 250, 280, 64, "Arc<Mutex<Receiver>>", "拿到锁的线程取最前面一条", role="lav")
d.line(575, 180, 575, 250, arrow="block")
d.text(585, 204, 120, 22, "recv", size=15)

d.box(200, 390, 220, 64, "工作线程 A", "正在核对第 1 条", role="mint")
d.box(520, 390, 220, 64, "工作线程 B", "正在核对第 2 条", role="mint")
d.line(400, 314, 310, 390, arrow="block", points=[(400, 352), (310, 352)])
d.line(540, 314, 630, 390, arrow="block", points=[(540, 352), (630, 352)])

d.box(330, 530, 280, 64, "Progress", "Mutex<Summary>，加一后马上放开", role="lav")
d.line(310, 454, 400, 530, arrow="block", points=[(310, 492), (400, 492)])
d.line(630, 454, 540, 530, arrow="block", points=[(630, 492), (540, 492)])
d.text(420, 470, 100, 22, "record", size=15, align="center")

d.footer(40, 622, "读图：没核对完的最多 2 + 4 + 1 条，不管总共有多少条。两条线程都退出后，接收端释放，send 返回 Err。", w=780)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
