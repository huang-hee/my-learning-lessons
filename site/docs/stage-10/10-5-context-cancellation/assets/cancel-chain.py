"""配图：一个失败，其余跟着取消：取消往下、错误往上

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
NAME = os.path.join(HERE, "cancel-chain")

d = Diagram("一个地址失败之后", "取消沿着 ctx 一路传到服务端，错误沿着返回值回到调用方", scheme="macaron")
XS = {"FetchAll": 130, "抓 /bad": 330, "抓 /a": 530, "服务端": 720}
ROLE = {"FetchAll": "key", "抓 /bad": "peach", "抓 /a": "lav", "服务端": "ext"}
TOP, BOTTOM = 110, 640
for name, x in XS.items():
    d.line(x, TOP + 44, x, BOTTOM, color=d.t.stroke("ext"), width=1, dashed=True)
for name, x in XS.items():
    d.box(x - 65, TOP, 130, 44, name, role=ROLE[name], size=16)

def msg(y, a, b, text, dashed=False, color=None, key=False):
    xa, xb = XS[a], XS[b]
    d.line(xa, y, xb, y, dashed=dashed, arrow="block", color=color, width=2.5 if key else None)
    d.text(min(xa, xb), y - 24, abs(xb - xa), 22, text, size=14, align="center")

RED = d.t.font("bad")
msg(196, "FetchAll", "抓 /bad", "fetch(ctx)")
msg(236, "FetchAll", "抓 /a", "")
d.text(336, 212, 190, 22, "fetch(ctx)", size=14, align="center")
msg(276, "抓 /a", "服务端", "GET /a")
msg(330, "抓 /bad", "FetchAll", "返回：连接被重置", dashed=True, color=RED)
d.box(30, 352, 230, 50, "cancel(抓取 /bad：…)", "第一个原因记进 ctx", role="note", size=15)
msg(436, "FetchAll", "抓 /a", "", key=True)
d.text(336, 412, 190, 22, "ctx.Done() 关闭", size=14, align="center")
msg(480, "抓 /a", "服务端", "断开连接", key=True)
d.box(630, 500, 160, 50, "停止计算", "r.Context() 取消", role="ok", size=15)
msg(560, "抓 /a", "FetchAll", "", dashed=True, color=RED)
d.text(336, 536, 190, 22, "返回：被取消", size=14, align="center")
d.box(20, 584, 330, 50, "Wait 结束，返回 Cause(ctx)", "抓取 /bad：连接被重置", role="note", size=15)

d.legend(40, 660, [("edge", "调用"), ("edge-key", "取消往下传"), ("edge-dashed", "返回错误")])
d.footer(40, 692, "读图：自上而下是时间。/a 的错误来得晚，Cause 只认第一个原因。", w=740)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
