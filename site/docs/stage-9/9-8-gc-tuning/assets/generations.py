"""配图：一个对象从 Eden 到老年代，名称和 -Xlog:gc+age 日志一致。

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
NAME = os.path.join(HERE, "generations")

d = Diagram("对象从分配到晋升", "按示例 Ages 的参数画：-Xmx32m，MaxTenuringThreshold=3", scheme="macaron")

d.group(40, 112, 810, 330, "新生代：Young GC 只回收这里")
new = d.box(70, 160, 200, 80, "new byte[1000]", "绝大多数对象", role="ext")
eden = d.box(350, 160, 200, 80, "Eden", "所有小对象先放这里", role="mint")
gone = d.box(620, 160, 200, 80, "没人引用", "不复制，整片区域直接清空", role="note")
s1 = d.box(70, 330, 200, 80, "Survivor", "age 1", role="peach")
s2 = d.box(350, 330, 200, 80, "另一块 Survivor", "age 2", role="peach")
s3 = d.box(620, 330, 200, 80, "Survivor", "age 3", role="peach")

d.group(40, 500, 810, 150, "老年代：满了才回收，或者由并发标记挑着回收")
big = d.box(70, 546, 200, 80, "大数组", "太大，不经过新生代", role="ext")
old = d.box(350, 546, 470, 80, "Old", "熬过 3 次 Young GC 的对象", role="lav")

d.edge(new, eden, "分配", src="R", dst="L")
d.edge(eden, gone, "死了", src="R", dst="L", dashed=True)
d.edge(eden, s1, "还活着：复制", src="B", dst="T", points=[(450, 285), (170, 285)])
d.edge(s1, s2, "复制", src="R", dst="L")
d.edge(s2, s3, "复制", src="R", dst="L")
d.edge(s3, old, "晋升", src="B", dst=(0.7872, 0))
d.edge(big, old, "直接分配", src="R", dst="L")

d.legend(40, 676, [("mint", "刚分配"), ("peach", "活过几次"), ("lav", "长期存活")])
d.footer(40, 708, "读图：每复制一次，对象头里的 age 加 1。Survivor 装不下时，不到年龄也会提前晋升。", w=800)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
