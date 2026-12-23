"""配图：先读后写的事务，用 BEGIN 和 BEGIN IMMEDIATE 时各在哪一步拿写锁。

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
NAME = os.path.join(HERE, "write-lock")

d = Diagram("写锁在哪一步拿", "另一条连接拿着写锁，我的事务要先读末尾序号，再写下一条", scheme="macaron")

LX, RX, W = 40, 424, 364
ROW_H, GAP = 58, 14


def column(x, title, rows):
    d.text(x, 112, W, 28, title, size=17, bold=True)
    y, last = 150, None
    for label, sub, role in rows:
        node = d.box(x, y, W, ROW_H, label, sub, role=role)
        if last:
            d.edge(last, node, src="B", dst="T")
        last = node
        y += ROW_H + GAP + 14
    return y


column(
    LX,
    "BEGIN",
    [
        ("BEGIN", "什么锁都没拿", "lav"),
        ("SELECT MAX(seq) 得到 1", "拿到读锁，读到的是旧末尾", "lav"),
        ("INSERT 2", "要把读锁升成写锁，对方占着", "bad"),
        ("立即报 database is locked", "5 秒的等待时间不起作用", "bad"),
    ],
)
end = column(
    RX,
    "BEGIN IMMEDIATE",
    [
        ("BEGIN IMMEDIATE", "一开始就要写锁，对方占着", "apricot"),
        ("等待，最多 busy_timeout", "对方写入序号 2 并提交", "apricot"),
        ("SELECT MAX(seq) 得到 2", "读到的是新末尾", "mint"),
        ("INSERT 3，提交", "成功", "mint"),
    ],
)
d.footer(
    40,
    end + 6,
    "读图：左边的事务手里有读锁，对方提交要等它放手，它又要等对方。再等也没有结果，所以 SQLite 不等，直接报错。先拿写锁再读，就不会互相等。",
    w=748,
)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
