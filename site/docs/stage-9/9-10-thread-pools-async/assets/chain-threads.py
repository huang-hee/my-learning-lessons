"""配图：CompletableFuture 的一条链，每一步在哪个线程上执行，对应 WhichThread.java 的 ①。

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
NAME = os.path.join(HERE, "chain-threads")

d = Diagram("一条链上的每一步，在哪个线程执行", "挂后续的时候，前一步都还没有完成", scheme="macaron")

LANES = [("main", "发起的线程"), ("tool-1", "tools 线程池"), ("worker-1", "公共线程池"), ("render-1", "render 线程池")]
Y = {}
for i, (name, sub) in enumerate(LANES):
    y = 110 + i * 108
    d.band(40, y, 730, 92, "", label_w=120)
    d.text(44, y + 20, 112, 28, name, size=16, bold=True, align="center")
    d.text(44, y + 48, 112, 22, sub, size=14, align="center")
    Y[name] = y + 16

W, H = 102, 60
build = d.box(172, Y["main"], 300, H, "搭好整条链", "马上返回，自己不执行任何一步", role="white")
join = d.box(654, Y["main"], W, H, "join()", "等结果", role="white")
s1 = d.box(172, Y["tool-1"], W, H, "supplyAsync", "…, tools", role="key", size=14, sub_color=d.t.bg)
s2 = d.box(300, Y["tool-1"], W, H, "thenApply", role="lav", size=14)
s3 = d.box(412, Y["worker-1"], W + 14, H, "thenApplyAsync", role="mint", size=14)
s4 = d.box(510, Y["render-1"], W + 14, H, "thenApplyAsync", "…, render", role="key", size=14, sub_color=d.t.bg)
s5 = d.box(654, Y["render-1"], W, H, "thenApply", role="lav", size=14)
d.edge(s1, s2, src="R", dst="L")
d.edge(s2, s3, src="R", dst="T")
d.edge(s3, s4, src=(0.5, 1), dst="L", points=[(470, Y["render-1"] + 30)])
d.edge(s4, s5, src="R", dst="L")
d.edge(s5, join, src="T", dst="B")
d.footer(40, 556, "读图：不带 Async 的留在前一步的线程上；带 Async 的换线程，没写线程池就去公共线程池。", w=730)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
