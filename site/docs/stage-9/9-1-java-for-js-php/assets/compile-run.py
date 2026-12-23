"""配图：Java 从源码到机器码经过哪些步骤，和 Node 直接运行源码对照。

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
NAME = os.path.join(HERE, "compile-run")

d = Diagram("从源码到运行，Java 比 Node 多一次编译", "左边是 Java，右边是 Node", scheme="macaron")

W, H = 290, 62
JAVA, NODE = 130, 500


def stage(y, h, label):
    d.group(40, y, 790, h)
    d.text(54, y, 60, h, label, size=16, bold=True)


stage(100, 268, "构建")
source = d.box(JAVA, 116, W, H, "Hello.java", "源码", role="lav")
javac = d.box(JAVA, 204, W, H, "javac", "检查类型，编译", role="peach")
klass = d.box(JAVA, 292, W, H, "Hello.class", "字节码，和操作系统无关", role="mint")
script = d.box(NODE, 292, W, H, "hello.mjs", "源码，不用先编译", role="lav")
d.edge(source, javac)
d.edge(javac, klass)

stage(396, 268, "运行")
load = d.box(JAVA, 412, W, H, "类加载", "按类路径找到 Hello.class", role="peach")
java_run = d.box(JAVA, 500, W, H, "解释执行字节码", "马上就能跑，但比较慢", role="peach")
java_jit = d.box(JAVA, 588, W, H, "JIT 编译成机器码", "只编译执行次数多的代码", role="key")
parse = d.box(NODE, 412, W, H, "V8 解析源码", "在内存里生成字节码", role="peach")
node_run = d.box(NODE, 500, W, H, "解释执行字节码", "马上就能跑，但比较慢", role="peach")
node_jit = d.box(NODE, 588, W, H, "JIT 编译成机器码", "只编译执行次数多的代码", role="key")
d.edge(klass, load)
d.edge(load, java_run)
d.edge(java_run, java_jit)
d.edge(script, parse)
d.edge(parse, node_run)
d.edge(node_run, node_jit)

d.legend(40, 684, [("lav", "源码"), ("mint", "编译产物"), ("peach", "处理步骤"), ("key", "热点代码")])
d.footer(40, 716, "读图：类型错误在 javac 这一步就被拦下；运行 Java 只需要 .class，不需要源码。", w=790)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
