"""配图：JDK 21 里，拿着 synchronized 的锁等待时，虚拟线程留在载体线程上。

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
NAME = os.path.join(HERE, "pinned-carriers")

d = Diagram("固定：等的时候没能让出载体线程", "JDK 21，两个载体线程，每个任务拿着自己的锁等 200 毫秒", scheme="macaron")


def panel(y, title, cells, waiting, result, role):
    d.group(30, y, 750, 208, title, label_size=16)
    d.text(48, y + 40, 200, 24, "载体线程", size=15, bold=True)
    d.text(420, y + 40, 200, 24, "堆内存", size=15, bold=True)
    for i, (name, sub, r) in enumerate(cells):
        d.box(48, y + 68 + i * 62, 310, 54, f"worker-{i + 1}：{name}", sub, role=r)
    for i, (name, sub, r) in enumerate(waiting):
        d.box(420, y + 68 + i * 62, 340, 54, name, sub, role=r)
    d.text(48, y + 216, 712, 26, result, size=15, bold=True)


panel(
    104,
    "ReentrantLock：等待时卸下",
    [("执行任务 7", "刚把任务 5 换下来", "mint"), ("执行任务 8", "刚把任务 6 换下来", "mint")],
    [("任务 1～6 在等", "栈存在堆里，不占线程", "lav"), ("没有任务在排队", "谁都不用等载体", "white")],
    "8 个任务几乎同时开始等，一共约 200 毫秒",
    "mint",
)
panel(
    372,
    "synchronized：固定在载体上",
    [("陪着任务 1 等", "什么也没执行", "note"), ("陪着任务 2 等", "什么也没执行", "note")],
    [("任务 3～8 在排队", "一行都还没有执行", "peach"), ("新来的虚拟线程也在排队", "哪怕它和这些锁无关", "peach")],
    "两个两个地做，一共约 800 毫秒",
    "note",
)
d.text(30, 630, 750, 26, "读图：下半部分 CPU 是空闲的，却没有载体线程可用。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
