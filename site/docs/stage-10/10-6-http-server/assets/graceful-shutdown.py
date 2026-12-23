"""配图：收到停止信号之后：不接新的，通知流，等手上的做完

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
NAME = os.path.join(HERE, "graceful-shutdown")

d = Diagram("按下 Ctrl+C 之后", "普通请求等它做完，流不会自己结束，要通知它", scheme="macaron")
XS = {"Run": 110, "http.Server": 310, "普通请求": 510, "流": 700}
ROLE = {"Run": "key", "http.Server": "lav", "普通请求": "mint", "流": "peach"}
TOP, BOTTOM = 110, 620
for x in XS.values():
    d.line(x, TOP + 44, x, BOTTOM, color=d.t.stroke("ext"), width=1, dashed=True)
for name, x in XS.items():
    d.box(x - 65, TOP, 130, 44, name, role=ROLE[name], size=16)

def msg(y, a, b, text, dashed=False, key=False, color=None):
    xa, xb = XS[a], XS[b]
    d.line(xa, y, xb, y, dashed=dashed, arrow="block", width=2.5 if key else None, color=color)
    if text:
        d.text(min(xa, xb), y - 24, abs(xb - xa), 22, text, size=14, align="center")

d.box(30, 172, 160, 40, "ctx 取消了", role="note", size=15)
msg(250, "Run", "http.Server", "Shutdown(限时)", key=True)
d.box(225, 266, 170, 50, "关掉监听", "新连接进不来了", role="ext", size=15)
msg(346, "http.Server", "Run", "Serve 立刻返回", dashed=True)
msg(392, "http.Server", "流", "", key=True)
d.text(316, 368, 188, 22, "RegisterOnShutdown", size=14, align="center")
d.box(610, 408, 180, 50, "发 error 事件", "service_unavailable", role="note", size=15)
msg(490, "流", "http.Server", "", dashed=True)
d.text(316, 466, 188, 22, "处理函数返回", size=14, align="center")
msg(530, "普通请求", "http.Server", "做完了，返回", dashed=True)
msg(580, "http.Server", "Run", "Shutdown 返回 nil", dashed=True)
d.legend(40, 640, [("edge-key", "通知"), ("edge-dashed", "返回")])
d.footer(40, 672, "读图：有一个一直不返回，限时一到 Shutdown 就返回错误，Run 再调用 Close 断开剩下的连接。", w=760)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
