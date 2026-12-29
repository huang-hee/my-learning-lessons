"""配图：panic、停机、崩溃三种中断各由谁收尾，算不算一次失败。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(subtitle_size=15, node_size=17, sub_size=14, edge_label_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "interruptions")

d = Diagram("三种中断，三种收尾", "正在执行第 2 次尝试时被打断", scheme="macaron")

COLUMNS = (150, 375, 600)
heads = (
    ("回调 panic", "进程还在", "lav"),
    ("正常停机", "收到 SIGTERM", "lav"),
    ("进程崩溃", "断电、kill -9", "lav"),
)
rows = (
    ("谁来收尾", (("当场 recover", None), ("退出前归还任务", None), ("下次启动时\n扫描记录", None)), "peach"),
    ("这次尝试\n记成", (("failed", None), ("cancelled", None), ("failed", None)), "key"),
    ("算进\n失败次数", (("算", None), ("不算", None), ("算", None)), "apricot"),
    ("任务接着", (("退避后再试", None), ("回到队列\n重启后马上做", None), ("退避后再试", None)), "mint"),
)
for x, (title, sub, role) in zip(COLUMNS, heads):
    d.box(x, 116, 205, 62, title, sub, role=role)
for index, (name, cells, role) in enumerate(rows):
    y = 200 + index * 76
    d.text(40, y, 105, 60, name, size=16, bold=True)
    for x, (title, sub) in zip(COLUMNS, cells):
        mark = "bad" if title == "算" else role
        d.box(x, y, 205, 60, title, sub, role=mark, size=16, sub_color=d.t.bg if mark == "key" else None)

d.text(40, 512, 770, 48, "读图：崩溃和 panic 都算失败，所以反复让进程崩溃的任务最多闹三次就进死信。\n停机是运维造成的，与任务无关，不扣它的次数。", size=15, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
