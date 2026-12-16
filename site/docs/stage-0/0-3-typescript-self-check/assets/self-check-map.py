"""配图：自测题的五类、四个练习与 R.1、R.2 两节补课的对应关系。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=18, sub_size=14, edge_label_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "self-check-map")

d = Diagram(
    "哪道题错了，补哪一节",
    "15 道自测题和 4 个练习分成五类，五类合起来对应 R.1、R.2 两节补课",
    scheme="macaron",
)

LEFT_X, LEFT_W, H = 40, 360, 70
RIGHT_X, RIGHT_W = 560, 300
groups = [
    ("收窄与可辨识联合", "第 1～4 题 · 练习 1", "R.1"),
    ("泛型约束与推断", "第 5～8 题 · 练习 2", "R.1"),
    ("satisfies 与类型注解", "第 15 题", "R.1"),
    ("条件类型与 infer", "第 9～11 题 · 练习 3", "R.2"),
    ("映射类型与模板字面量", "第 12～14 题 · 练习 4", "R.2"),
]
r1 = d.box(
    RIGHT_X,
    170,
    RIGHT_W,
    120,
    "R.1 类型收窄与泛型",
    "可辨识联合、穷尽检查、\n类型谓词、泛型约束",
    role="lav",
)
r2 = d.box(
    RIGHT_X,
    430,
    RIGHT_W,
    120,
    "R.2 条件类型与映射类型",
    "infer、分布式条件类型、\n模板字面量、用 as 改键",
    role="mint",
)
for i, (title, sub, target) in enumerate(groups):
    y = 140 + i * 90 + (40 if i >= 3 else 0)
    role = "lav" if target == "R.1" else "mint"
    box = d.box(LEFT_X, y, LEFT_W, H, title, sub, role=role)
    d.edge(box, r1 if target == "R.1" else r2, src="R", dst="L")
d.edge(r1, r2, "R.2 以 R.1 为前置", src="B", dst="T")

bottom = 620
d.legend(40, bottom + 10, [("lav", "对应 R.1"), ("mint", "对应 R.2"), ("edge", "答错时去补的课")])
d.footer(40, bottom + 42, "读图：左边是题目的分类和题号，箭头指向答错时要补的那一节。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
