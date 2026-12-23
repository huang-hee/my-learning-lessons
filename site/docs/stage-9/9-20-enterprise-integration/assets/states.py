"""配图：一张申请单有两个状态，决定和同步各走各的。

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
NAME = os.path.join(HERE, "states")

d = Diagram("一张申请单，两个状态", "人做的决定，和企业系统知不知道，是两件事", scheme="macaron")
d.group(40, 108, 780, 268, "status：人的决定", label_size=15)
p = d.box(60, 224, 180, 58, "pending", "等人处理", role="lav")
a = d.box(560, 142, 240, 58, "approved", "批准", role="mint")
r = d.box(560, 224, 240, 58, "rejected", "拒绝", role="peach")
e = d.box(560, 306, 240, 58, "expired", "过了 48 小时没人处理", role="white")
d.line(240, 253, 560, 253, arrow="block")
d.line(300, 253, 560, 171, arrow="block", points=[(300, 171)])
d.line(300, 253, 560, 335, arrow="block", points=[(300, 335)])
d.text(310, 144, 240, 24, "别人批准", size=14, align="center")
d.text(310, 226, 240, 24, "别人拒绝", size=14, align="center")
d.text(310, 308, 240, 24, "后台清理", size=14, align="center")

d.group(40, 412, 780, 262, "sync_status：企业系统知道了没有", label_size=15)
n = d.box(60, 460, 130, 58, "none", "还没决定", role="white")
w = d.box(280, 460, 140, 58, "pending", "等着发送", role="lav")
c = d.box(510, 460, 130, 58, "accepted", "已登记", role="mint")
f = d.box(690, 460, 116, 58, "completed", "已办结", role="mint")
x = d.box(280, 596, 140, 58, "failed", "进了死信", role="bad")
d.edge(n, w, src="R", dst="L", label="有决定")
d.edge(w, c, src="R", dst="L", label="登记成功")
d.edge(c, f, src="R", dst="L")
d.edge(w, x, src="B", dst="T")
for i, why in enumerate(("对方拒绝", "没办成满 4 次", "过了 24 小时")):
    d.text(200, 526 + 22 * i, 142, 22, why, size=14, align="right")
d.line(395, 518, 722, 518, arrow="block", points=[(395, 560), (722, 560)])
d.line(420, 625, 775, 518, arrow="block", points=[(775, 625)], dashed=True)
d.text(430, 598, 310, 24, "回调仍然可能到", size=14, align="center")
d.text(405, 534, 310, 24, "回调先到时，直接到已办结", size=14, align="center")
d.text(40, 688, 780, 26, "读图：放弃登记只改下面的状态，上面那个决定不受影响。企业系统的进展按序号只进不退。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
