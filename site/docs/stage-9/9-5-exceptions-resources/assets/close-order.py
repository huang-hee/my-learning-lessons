"""配图：try-with-resources 出错时的先后顺序，几个异常分别去了哪里。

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
NAME = os.path.join(HERE, "close-order")

d = Diagram("try-with-resources 出错时，按什么顺序执行", "三个地方都抛了异常，最后抛出来的是哪一个", scheme="macaron")

L, W, H, R, RW = 40, 380, 62, 520, 300
steps = [
    ("打开 连接", "括号里从左到右依次打开", "lav"),
    ("打开 语句", "它要用到前面打开的连接", "lav"),
    ("执行 try 块", "throw 查询超时，后面的不再执行", "peach"),
    ("关闭 语句", "后打开的先关，这次关闭失败了", "apricot"),
    ("关闭 连接", "上一个关闭失败，也照样会关它", "apricot"),
    ("catch、finally", "资源已经全部关好，才轮到它们", "mint"),
]
nodes = []
for i, (title, sub, role) in enumerate(steps):
    nodes.append(d.box(L, 116 + i * 92, W, H, f"{i + 1}　{title}", sub, role=role))
    if i:
        d.edge(nodes[i - 1], nodes[i], src="B", dst="T")

first = d.box(R, 300, RW, H, "主异常：查询超时", "最先发生，最后抛出来的就是它", role="key", sub_color=d.t.bg)
held = d.box(R, 434, RW, 80, "主异常的 getSuppressed()", "关闭 语句 失败、关闭 连接 失败", role="lav")
d.edge(nodes[2], first, src="R", dst="L")
d.edge(nodes[3], held, src="R", dst="L", points=[(470, 423), (470, 474)])
d.edge(nodes[4], held, src="R", dst="L", points=[(470, 515), (470, 474)])
d.edge(held, first, "挂在它身上", src="T", dst="B", dashed=True)
d.edge(first, nodes[5], src="R", dst="R", points=[(850, 331), (850, 607)])

d.legend(40, 686, [("lav", "打开"), ("peach", "try 块"), ("apricot", "关闭"), ("mint", "你写的 catch、finally")])
d.footer(40, 718, "读图：try 块没有抛异常、只有关闭失败时，关闭的那个异常就成了主异常。", w=800)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
