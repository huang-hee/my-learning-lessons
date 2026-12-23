"""配图：一次并发标记的阶段，名称和 GC 日志一致。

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
NAME = os.path.join(HERE, "concurrent-mark")

d = Diagram("一次并发标记，应用只停三小段", "名称和日志一致，从上往下是时间顺序", scheme="macaron")

d.group(40, 112, 380, 640, "停顿：应用线程全部停下")
d.group(470, 112, 380, 640, "并发：和应用线程同时运行")

start = d.box(70, 160, 320, 76, "Pause Young (Concurrent Start)", "顺带记下 GC Roots 直接引用的对象", role="peach", size=15)
mark = d.box(500, 256, 320, 76, "Concurrent Mark From Roots", "沿着引用标记整个堆，最长的一段", role="mint", size=15)
remark = d.box(70, 352, 320, 76, "Pause Remark", "补上标记期间改过的引用，回收全空的区域", role="peach", size=15)
rebuild = d.box(500, 448, 320, 76, "Concurrent Rebuild Remembered Sets", "记下谁引用着要回收的老年代区域", role="mint", size=15)
clean = d.box(70, 544, 320, 76, "Pause Cleanup", "定下哪些 Old 区域值得收", role="peach", size=15)
mixed = d.box(70, 650, 320, 76, "Pause Young (Mixed)", "真正回收老年代，分几次做完", role="key", size=15)
app = d.box(500, 610, 320, 76, "应用继续处理请求", "中间照样会穿插普通的 Young GC", role="ext", size=15)

d.edge(start, mark, src="R", dst="T", points=[(660, 198)])
d.edge(mark, remark, src="B", dst="R", points=[(660, 390)])
d.edge(remark, rebuild, src="B", dst="L", points=[(230, 486)])
d.edge(rebuild, clean, src="B", dst="R", points=[(660, 582)])
d.edge(clean, mixed, src="B", dst="T")

d.legend(40, 780, [("peach", "标记要用的停顿"), ("key", "回收老年代的停顿"), ("mint", "并发阶段")])
d.footer(40, 812, "读图：Remark 只能收掉全是垃圾的老年代区域。还有活对象的那些，要等后面的 Mixed 来收。", w=800)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
