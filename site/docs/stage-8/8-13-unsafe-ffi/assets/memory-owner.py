"""配图：C 接口和 Node 句柄两条路上，一块内存由谁分配、谁拿着、谁释放。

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
NAME = os.path.join(HERE, "memory-owner")

d = Diagram("谁分配，就由谁释放", "跨过边界的只是一个地址，内存始终由 Rust 分配和收回", scheme="macaron")

STEP_X, HOLD_X, BOX_X, TEXT_X, H = 60, 296, 474, 664, 46


def heads(y, title):
    d.text(STEP_X, y, 230, 24, title, size=16, bold=True)
    d.text(HOLD_X, y, 130, 24, "谁拿着地址", size=15, bold=True, align="center")
    d.text(BOX_X, y, 338, 24, "Rust 的堆", size=15, bold=True, align="center")


def step(y, call, note):
    d.text(STEP_X, y - 4, 230, 26, call, size=16, bold=True)
    d.text(STEP_X, y + 22, 230, 24, note, size=14, color=d.t.muted)


def cell(x, y, w, label, role):
    return d.box(x, y, w, H, label, role=role, shape="square", bold=False)


# 第一条路：C 接口
d.group(40, 110, 800, 196)
heads(122, "① C 接口")
step(168, "policy_label_new", "CString::into_raw 交出")
d.edge(cell(HOLD_X, 164, 130, "调用方的指针", "lav"), cell(BOX_X, 164, 338, "每晚 650 元 \\0", "mint"), src="R", dst="L")
step(240, "policy_label_free", "CString::from_raw 收回")
cell(HOLD_X, 236, 130, "指针作废", "pending")
cell(BOX_X, 236, 338, "已释放", "pending")

# 第二条路：Node 句柄
d.group(40, 324, 800, 268)
heads(336, "② Node 句柄")
step(382, "openPolicy", "Box::into_raw 交出")
handle = cell(HOLD_X, 378, 130, "JS 的句柄", "lav")
box = cell(BOX_X, 378, 136, "Box：label", "mint")
d.edge(handle, box, src="R", dst="L")
d.edge(box, cell(TEXT_X, 378, 148, "每晚 650 元", "mint"), src="R", dst="L")
step(454, "closePolicy", "只放掉里面的文字")
d.edge(cell(HOLD_X, 450, 130, "JS 的句柄", "lav"), cell(BOX_X, 450, 136, "Box：None", "mint"), src="R", dst="L")
cell(TEXT_X, 450, 148, "已释放", "pending")
step(526, "垃圾回收 → drop_policy", "Box::from_raw 收回")
cell(HOLD_X, 522, 130, "句柄没有了", "pending")
cell(BOX_X, 522, 136, "已释放", "pending")

d.legend(40, 610, [("lav", "只拿着地址的一方"), ("mint", "还活着的内存"), ("pending", "已经失效")])
d.footer(40, 642, "读图：每块内存只有一个 into_raw，也只对应一个 from_raw。多一次是重复释放，少一次是泄漏。", w=800)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
