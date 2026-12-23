"""配图：源码里的类型参数编译后变成了什么：上界、强制转换和桥方法。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=14, edge_label_size=15, panel_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "erasure")

d = Diagram("类型参数编译之后变成了什么", "左边是源码，右边是运行时真正执行的（Erasure.java）", scheme="macaron")

LEFT, RIGHT, W = 60, 470, 340
d.group(40, 100, 380, 446)
d.text(LEFT, 110, W, 26, "源码", size=16, bold=True)
d.group(450, 100, 380, 446)
d.text(RIGHT, 110, W, 26, "运行时", size=16, bold=True)


def row(y, title, sub, result, result_sub, h=66, role="mint"):
    left = d.box(LEFT, y, W, h, title, sub, role="lav")
    right = d.box(RIGHT, y, W, h, result, result_sub, role=role)
    d.edge(left, right, src="R", dst="L")


row(146, "T get()", "T extends Comparable<T>", "Comparable get()", "T 换成它的上界，没有上界就是 Object")
row(230, "Box<String> box", "方法的参数", "Box box", "对象不记得 <String>，问不出来")
row(314, "box.get().length()", "取出来直接当 String 用", "checkcast String", "编译器插入一次强制转换", role="key")
left = d.box(LEFT, 398, W, 66, "void set(String value)", "NameBox 改写父类的方法", role="lav")
own = d.box(RIGHT, 398, W, 66, "set(String)", "自己写的", role="mint")
bridge = d.box(RIGHT, 480, W, 56, "set(Comparable)", "桥方法：先强制转换，再调用上面那个", role="peach")
d.edge(left, own, src="R", dst="L")
d.edge(left, bridge, src="B", dst="L")

d.legend(40, 566, [("lav", "你写的"), ("mint", "擦除后的样子"), ("key", "自动插入的检查"), ("peach", "自动生成的方法")])
d.footer(40, 598, "读图：类型检查全在编译时做完，运行时只剩强制转换；转换失败就是 ClassCastException。", w=790)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
