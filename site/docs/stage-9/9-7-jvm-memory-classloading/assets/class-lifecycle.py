"""配图：一个类从 .class 文件到能用，经过哪几步，每步会报什么错。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=14, edge_label_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "class-lifecycle")

d = Diagram("一个类从文件到能用要走五步", "前四步可以提前做，最后一步要等到真正用到它", scheme="macaron")

steps = [
    ("1　加载", "找到字节，建出 Class 对象", "ClassNotFoundException", "lav"),
    ("2　验证", "检查字节码合不合规矩", "VerifyError", "lav"),
    ("3　准备", "静态字段分配空间，先给 0、null", "", "lav"),
    ("4　解析", "把名字换成真正的类、方法、字段", "NoClassDefFoundError、NoSuchMethodError", "lav"),
    ("5　初始化", "按源码顺序执行静态赋值和 static 块", "ExceptionInInitializerError", "mint"),
]
previous = None
for i, (title, sub, error, role) in enumerate(steps):
    y = 116 + i * 108
    node = d.box(40, y, 380, 74, title, sub, role=role)
    if previous:
        d.edge(previous, node, src="B", dst="T")
    if error:
        bad = d.box(520, y, 330, 74, error.split("、")[0], error.split("、")[1] if "、" in error else None, role="peach", size=16)
        d.edge(node, bad, src="R", dst="L", dashed=True)
    previous = node
d.box(520, 116 + 2 * 108, 330, 74, "这时 size 是 0", "Preparation.java 里看到的就是它", role="note")

d.legend(40, 668, [("lav", "加载和链接"), ("mint", "只执行一次"), ("peach", "这一步失败时的报错"), ("note", "能观察到的现象")])
d.footer(40, 700, "读图：验证、准备、解析合称链接。解析可以拖到第一次用到那个名字时才做。", w=800)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
