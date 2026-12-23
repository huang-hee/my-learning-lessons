"""配图：读取文件占住哪个线程：普通命令、只写 async、spawn_blocking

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
NAME = os.path.join(HERE, "threads")

d = Diagram("读文件的时候，谁在等", "同一次慢读取，三种写法占住的线程不同", scheme="macaron")

X0 = 200
cols = [("主线程", "收鼠标、画窗口"), ("异步工作线程", "数量约等于核心数"), ("阻塞线程池", "专门用来等")]
for i, (name, note) in enumerate(cols):
    d.box(X0 + i * 190, 100, 176, 62, name, note, role="lav")

rows = [
    ("fn read_policy", "不带 async", 0, "窗口动不了", "peach"),
    ("async fn", "函数体里直接读", 1, "其他异步命令排队", "peach"),
    ("async fn", "加 spawn_blocking", 2, "都不受影响", "mint"),
]
for r, (name, note, busy, result, role) in enumerate(rows):
    y = 190 + r * 120
    d.box(20, y, 164, 86, name, note, role="white")
    for i in range(3):
        if i == busy:
            d.box(X0 + i * 190, y, 176, 86, "读文件", result, role=role)
        else:
            d.box(X0 + i * 190, y, 176, 86, "空闲", role="pending", bold=False, dashed=True)

d.text(20, 560, 740, 24, "读图：读取本身一样慢，差别只在慢的这段时间占住了哪一种线程。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
