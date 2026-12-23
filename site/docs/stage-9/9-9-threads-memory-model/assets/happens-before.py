"""配图：借 volatile 变量交接数据时，几条先行发生规则怎样连成一条链。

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
NAME = os.path.join(HERE, "happens-before")

d = Diagram("为什么读到 ready 就一定读得到 tools", "两条同线程的箭头，加一条 volatile 的箭头，连起来就是保证", scheme="macaron")

d.group(40, 110, 320, 330, "加载线程：load()", label_size=17)
d.group(440, 110, 320, 330, "请求线程：serve()", label_size=17)
write_tools = d.box(70, 150, 260, 64, "tools = Map.of(…)", "写普通字段", role="peach")
write_ready = d.box(70, 260, 260, 64, "ready = true", "写 volatile 字段", role="key", sub_color=d.t.bg)
read_ready = d.box(470, 260, 260, 64, "while (!ready) …", "读到 true，离开循环", role="key", sub_color=d.t.bg)
read_tools = d.box(470, 360, 260, 64, "tools.size()", "读普通字段", role="peach")

d.edge(write_tools, write_ready, "① 同一线程，写在前面", src="B", dst="T")
d.edge(write_ready, read_ready, "② volatile", src="R", dst="L", key=True)
d.edge(read_ready, read_tools, "③", src="B", dst="T")
d.edge(write_tools, read_tools, "①②③ 连起来：读到的 tools 一定是写好的", src="L", dst="B", dashed=True, points=[(20, 182), (20, 470), (600, 470)], label_offset=0.35)
d.footer(40, 500, "读图：没有 ②，两边就连不起来，对方可能先看到 ready，再看到旧的 tools，或者一直看不到 ready。", w=720)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
