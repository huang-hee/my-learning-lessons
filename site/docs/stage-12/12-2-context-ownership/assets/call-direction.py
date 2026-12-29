"""配图：工作台里谁调用谁。箭头从发起请求的一方指向收到请求的一方。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=14, edge_label_size=14, band_size=16, panel_size=15, subtitle_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "call-direction")

d = Diagram("谁调用谁", "箭头从发起请求的一方，指向收到请求的一方", scheme="macaron")

web = d.box(120, 108, 190, 64, "浏览器", "React 工作台", role="lav")
desktop = d.box(350, 108, 190, 64, "桌面端", "Rust / Tauri", role="lav")

edge = d.box(120, 236, 420, 64, "Edge", "Rust，唯一的公开入口", role="key")
policy = d.box(600, 236, 150, 64, "策略边车", "Rust", role="mint")
d.edge(web, edge, src=(0.5, 1), dst=(0.226, 0))
d.edge(desktop, edge, src=(0.5, 1), dst=(0.774, 0))
d.edge(edge, policy, src="R", dst="L")

bff = d.box(120, 364, 420, 64, "BFF", "Node，把各服务的结果组成工作台的业务", role="apricot")
d.edge(edge, bff, src="B", dst="T")

W, GAP = 134, 12
names = [
    ("实时网关", "Node", "realtime"),
    ("Agent Core", "Node", "agent"),
    ("知识服务", "Python", "knowledge"),
    ("任务执行器", "Go", "task"),
    ("企业连接器", "Java", "enterprise"),
]
boxes = {}
Y = 520
for i, (title, sub, key) in enumerate(names):
    x = 40 + i * (W + GAP)
    boxes[key] = d.box(x, Y, W, 64, title, sub, role="peach")
    cx = x + W / 2
    d.line(cx, 474, cx, Y, arrow="block")
d.line(330, 428, 330, 474)
d.line(40 + W / 2, 474, 40 + 4 * (W + GAP) + W / 2, 474)

# 实时网关向 Agent Core 读事件流
rx, ax = 40 + W / 2, 40 + W + GAP + W / 2
d.line(rx, Y + 64, ax, Y + 64, points=[(rx, Y + 96), (ax, Y + 96)], arrow="block")
d.text(rx - 40, Y + 100, 260, 24, "读事件流", size=14)

# 企业连接器把回执推回公开入口
ex = 40 + 4 * (W + GAP) + W
d.line(ex, Y + 32, 540, 284, points=[(785, Y + 32), (785, 336), (572, 336), (572, 284)], dashed=True, arrow="block")
d.text(590, 340, 180, 44, "签名的 Webhook\n回执走公开入口", size=14)

d.text(40, 652, 720, 24, "桌面端和浏览器一样，只认识 Edge；内部服务之间不绕过 BFF 去改工作台的数据", size=14)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
