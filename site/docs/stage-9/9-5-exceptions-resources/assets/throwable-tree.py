"""配图：Java 的异常类继承关系，哪些受检、哪些不受检。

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
NAME = os.path.join(HERE, "throwable-tree")

d = Diagram("能 throw 的只有 Throwable 和它的子类", "受不受检，只看它在哪一支下面", scheme="macaron")

H = 56
root = d.box(300, 110, 220, H, "Throwable", "栈轨迹、cause 都在这里", role="lav")
error = d.box(40, 230, 200, H, "Error", "JVM 自己出了问题", role="peach")
exc = d.box(420, 230, 200, H, "Exception", "程序可能处理的失败", role="lav")
d.edge(root, error, src="B", dst="T")
d.edge(root, exc, src="B", dst="T")

errors = d.group(40, 350, 200, 258, "非受检", label_size=15)
d.box(54, 400, 172, 72, "OutOfMemoryError", "堆用完了", role="peach", size=15)
d.box(54, 500, 172, 72, "StackOverflowError", "递归太深", role="peach", size=15)

checked = d.group(264, 350, 236, 258, "受检：catch 或写 throws", label_size=15)
d.box(280, 392, 204, 48, "IOException", role="apricot")
d.box(280, 454, 204, 48, "SQLException", role="apricot")
d.box(280, 516, 204, 64, "InterruptedException", "有人请求线程停下", role="apricot")

runtime = d.group(524, 350, 296, 258, "RuntimeException：非受检", label_size=15)
names = ["NullPointerException", "IllegalArgumentException", "UncheckedIOException", "AgentException"]
for i, name in enumerate(names):
    d.box(540, 390 + i * 52, 264, 44, name, role="key" if name == "AgentException" else "mint")

d.edge(error, errors, src="B", dst="T")
d.edge(exc, checked, src="B", dst="T")
d.edge(exc, runtime, src="B", dst="T")

d.legend(40, 634, [("apricot", "编译器会检查"), ("mint", "编译器不管"), ("peach", "不要捕获"), ("key", "这节课自己定义的")])
d.footer(40, 666, "读图：Error 和 RuntimeException 两支以外的都是受检异常，自己定义的类也按这条规则算。", w=780)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
