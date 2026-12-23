"""配图：两次采样的结果画成火焰图，宽度是样本占比。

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
NAME = os.path.join(HERE, "sample-flame")

d = Diagram("采样结果怎样读", "按 sample 给出的样本数重画，不是工具截图。宽度是样本占比，上面的调用下面的", scheme="macaron")

X, W, H = 40, 748, 44


def flame(y, title, note, rows):
    d.text(X, y, W, 28, title, size=17, bold=True)
    d.text(X, y + 28, W, 24, note, size=14, color=d.t.muted)
    y += 62
    for row in rows:
        for start, share, label, role in row:
            d.box(X + W * start, y, W * share, H, label, role=role, shape="square", bold=role == "key", size=15)
        y += H + 6
    return y


y = flame(
    112,
    "① 线性查找",
    "每批 760 微秒，共 2495 份样本",
    [
        [(0, 1, "main　100%", "lav")],
        [(0, 0.943, "look_up　94%", "lav"), (0.947, 0.053, "", "apricot")],
        [(0, 0.94, "find_linear　94%", "key")],
    ],
)
d.text(X, y + 2, W, 24, "右边的窄条是 write_line 4% 和 parse_claim，合起来不到 6%", size=14)
y = flame(
    y + 48,
    "② 换成索引",
    "每批 107 微秒，共 2332 份样本",
    [
        [(0, 1, "main　100%", "lav")],
        [
            (0, 0.617, "look_up　62%", "lav"),
            (0.621, 0.263, "write_line　26%", "apricot"),
            (0.888, 0.112, "其他", "pending"),
        ],
        [(0, 0.614, "Catalog::find　61%", "key")],
    ],
)
d.footer(X, y + 12, "读图：从 main 往下找，直到一块很宽、它下面再没有同样宽的块，时间就花在那里。两张图都是 100%，总时间要另看每批用了多久。", w=W)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
