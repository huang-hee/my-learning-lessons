"""配图：把 String 传进函数，头搬进函数的栈帧，函数结束时内容被清理。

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
NAME = os.path.join(HERE, "call-move")

d = Diagram("传参也是移动：谁拿着头，谁负责清理", "main 调用 archive(identity) 的前、中、后", scheme="macaron")

CELL_W, CELL_H = 72, 42
MAIN_X, CALL_X, HEAP_X = 60, 318, 600


def header(x, y, name, role="peach"):
    d.text(x, y - 26, 216, 22, name, size=15, bold=True, color=d.t.muted if role == "pending" else None)
    cells = [
        d.box(x + i * CELL_W, y, CELL_W, CELL_H, value, role=role, shape="square", bold=False)
        for i, value in enumerate(["指针", "长 9", "容量 9"])
    ]
    return cells[-1]


def stage(y, title):
    d.group(40, y, 780, 150)
    d.text(60, y + 10, 740, 24, title, size=16, bold=True)
    d.text(MAIN_X, y + 122, 216, 20, "main 的栈帧", size=14, color=d.t.muted)
    d.text(HEAP_X, y + 122, 200, 20, "堆", size=14, color=d.t.muted)


def heap(y, role="mint", text="travel/v2"):
    return d.box(HEAP_X, y, 200, CELL_H, text, role=role, shape="square")


stage(110, "① 调用之前：main 拿着头")
a = header(MAIN_X, 184, "identity")
d.edge(a, heap(184), src="R", dst="L")

stage(276, "② archive 执行中：头搬进了 archive 的参数")
header(MAIN_X, 350, "identity（已移走）", role="pending")
b = header(CALL_X, 350, "identity（archive 的参数）")
d.text(CALL_X, 398, 216, 20, "archive 的栈帧", size=14, color=d.t.muted)
d.edge(b, heap(350), src="R", dst="L")

stage(442, "③ archive 返回：参数离开作用域，内容被释放")
header(MAIN_X, 516, "identity（已移走）", role="pending")
heap(516, role="pending", text="已归还")
d.text(CALL_X, 516, 250, CELL_H, "archive 的栈帧整块收回，\nmain 再读 identity 就会读到\n已归还的内存，所以编译器不让读", size=14)

d.legend(40, 612, [("peach", "当前的主人"), ("pending", "已经移走或已归还"), ("mint", "文本内容")])
d.footer(40, 642, "读图：返回值反过来走一遍，头从函数的栈帧搬到调用方，内容同样不动。", w=780)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
