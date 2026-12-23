"""配图：嵌入字段的方法提升：调用从哪里进、落到谁的方法上。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=14, edge_label_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "embedding")

d = Diagram("嵌入：方法被提升，但不是继承", "w.Info 和 w.Start 最后分别执行了谁的方法", scheme="macaron")

CALL_X, CALL_W, H = 40, 180, 68

d.group(290, 120, 530, 400, "Worker{ Logger; ID int }", label_size=16)
d.group(310, 300, 490, 200, "Logger　嵌入在 Worker 里", label_size=16, fill=d.t.bg)

call_info = d.box(CALL_X, 180, CALL_W, H, 'w.Info("开始")', "外层有同名方法", role="peach")
call_start = d.box(CALL_X, 390, CALL_W, H, "w.Start()", "Worker 没有 Start", role="peach")

own = d.box(330, 180, 190, H, "Info", "Worker 自己写的", role="key", sub_color=d.t.bg)
start = d.box(330, 390, 190, H, "Start", "被提升出来", role="lav")
inner = d.box(610, 390, 170, H, "Info", "Logger 的", role="lav")

d.edge(call_info, own, src="R", dst="L")
d.edge(call_start, start, src="R", dst="L")
d.edge(own, inner, "w.Logger.Info", src="R", dst="T", label_offset=0.45)
d.edge(start, inner, "l.Info", src="R", dst="L")

d.legend(40, 545, [("peach", "调用方写的代码"), ("key", "外层覆盖的方法"), ("lav", "Logger 的方法")])
d.footer(40, 577, "读图：Start 里的 l 是 Logger，它不知道外面有 Worker，所以调到的是 Logger 自己的 Info。", w=780)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
