"""配图：同一批两条记录，逐条提交和放进一个事务，出错后文件里各剩什么。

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
NAME = os.path.join(HERE, "batch-rollback")

d = Diagram("第二条失败后，第一条还在不在", "出差 A 原有序号 1、2，这一批写序号 3 和已经存在的序号 1", scheme="macaron")

STEPS = ["写入 3", "写入 1", "返回错误后"]
X = [196, 392, 588]
W = 180


def lane(y, title, note, mine, file):
    d.group(40, y, 748, 218)
    d.text(58, y + 14, 700, 26, title, size=17, bold=True)
    d.text(58, y + 40, 700, 24, note, size=14, color=d.t.muted)
    d.text(58, y + 88, 130, 24, "写连接", size=15, bold=True)
    d.text(58, y + 158, 130, 24, "数据库文件", size=15, bold=True)
    for x, (label, sub, role) in zip(X, mine):
        d.box(x, y + 74, W, 54, label, sub, role=role, shape="square")
    for x, (label, role) in zip(X, file):
        d.box(x, y + 148, W, 46, label, role=role, shape="square", bold=role == "bad")


for x, step in zip(X, STEPS):
    d.text(x, 112, W, 24, step, size=15, bold=True, align="center")

lane(
    144,
    "① 逐条执行，每条自动提交",
    "第一条成功的那一刻就已经生效",
    [("INSERT 3", "成功，已提交", "mint"), ("INSERT 1", "主键冲突", "bad"), ("Err", "没有东西可撤销", "lav")],
    [("1、2、3", "mint"), ("1、2、3", "mint"), ("1、2、3", "bad")],
)
lane(
    378,
    "② 一个事务，最后才提交",
    "提交之前，文件和别的连接都看不到变化",
    [("INSERT 3", "成功，未提交", "apricot"), ("INSERT 1", "主键冲突", "bad"), ("tx 离开作用域", "自动回滚", "lav")],
    [("1、2", "mint"), ("1、2", "mint"), ("1、2", "mint")],
)
d.footer(40, 614, "读图：两种做法都返回 Err。差别在最右一列，逐条提交多留下一条序号 3。", w=748)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
