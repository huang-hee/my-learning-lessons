"""配图：Where.java 里的局部变量、对象、类信息分别放在哪块内存。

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
NAME = os.path.join(HERE, "runtime-areas")

d = Diagram("Where.java 用到的每样东西放在哪里", "左边每条线程各有一份，右边全部线程共用", scheme="macaron")

d.group(40, 112, 330, 640, "main 线程自己的")
d.text(60, 146, 290, 26, "虚拟机栈（-Xss）", size=16, bold=True)
d.group(56, 178, 298, 214, "栈帧 fill", fill="#FFFFFF")
d.box(72, 214, 266, 44, "blocks = 10，bytes = 1048576", role="lav", size=15)
d.box(72, 268, 266, 44, "i = 3", role="lav", size=15)
block = d.box(72, 322, 266, 44, "block　引用", role="peach", size=15)
d.group(56, 410, 298, 110, "栈帧 main", fill="#FFFFFF")
direct = d.box(72, 450, 266, 44, "direct　引用", role="peach", size=15)
d.box(56, 548, 298, 70, "程序计数器", "执行到哪条字节码", role="ext")
d.box(56, 640, 298, 84, "本地方法栈", "HotSpot 里和虚拟机栈是同一个", role="ext")

d.group(430, 112, 420, 408, "堆（-Xmx）")
mirror = d.box(450, 152, 180, 66, "Class 对象 Where", "静态字段 CACHE", role="mint")
cache = d.box(670, 152, 160, 66, "ArrayList", "size = 4", role="mint")
data = d.box(670, 311, 160, 66, "byte[]", "1048576 个字节", role="mint")
buffer = d.box(450, 443, 380, 58, "ByteBuffer 对象", "只有几十字节，记着地址", role="mint")
d.edge(mirror, cache, src="R", dst="L")
d.edge(cache, data, "第 4 个元素", src="B", dst="T")
d.edge(block, data, src="R", dst="L")
d.edge(direct, buffer, src="R", dst="L")

meta = d.box(430, 548, 200, 176, "元空间", "类 Where 的方法、字节码、运行时常量池", role="apricot")
native = d.box(650, 548, 200, 176, "直接内存", "20 MB 数据本身，不归垃圾回收器搬动", role="apricot")
d.edge(buffer, native, src=(0.789, 1), dst=(0.5, 0))

d.legend(40, 776, [("lav", "数值，直接放在栈帧里"), ("peach", "引用"), ("mint", "对象"), ("apricot", "堆外的共用内存")])
d.footer(40, 808, "读图：画的是 fill 循环到 i = 3、刚执行完 CACHE.add(block) 的那一刻。", w=800)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
