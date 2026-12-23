"""配图：接口值里的两格：类型和数据，解释为什么装着 nil 指针的接口不等于 nil。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=14, edge_label_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "interface-value")

d = Diagram("接口值有两格：类型和数据", "两格都空，err == nil 才成立", scheme="macaron")

X, CELL_W, CELL_H = 60, 230, 68
RESULT_X = 600


def row(y, h, code, type_text, data_text, is_nil, type_role, data_role):
    """画一种情况：代码、两格内容、和 nil 比较的结果，返回数据那一格。"""
    d.group(40, y, 780, h)
    d.text(X, y + 12, 740, 24, code, size=16, bold=True)
    d.box(X, y + 48, CELL_W, CELL_H, type_text, "类型", role=type_role, shape="square")
    data = d.box(X + CELL_W, y + 48, CELL_W, CELL_H, data_text, "数据", role=data_role, shape="square")
    d.box(RESULT_X, y + 54, 200, 56, f"err == nil 是 {is_nil}", role="ok" if is_nil == "true" else "bad")
    return data


row(110, 136, "① var err error　还没赋值", "nil", "nil", "true", "pending", "pending")
row(266, 136, "② var p *EmptyIDError; err = p　装了一个空指针", "*EmptyIDError", "nil", "false", "lav", "pending")
data = row(422, 226, "③ err = &EmptyIDError{}　装了一个真的错误", "*EmptyIDError", "地址", "false", "lav", "mint")
target = d.box(X + CELL_W, 580, CELL_W, 48, "EmptyIDError{}", role="mint")
d.edge(data, target, src="B", dst="T")

d.legend(40, 668, [("pending", "空的一格"), ("lav", "记着具体类型"), ("mint", "指向真正的数据")])
d.footer(40, 700, "读图：② 的数据是空的，但类型那一格有内容，所以它不等于 nil。", w=780)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
