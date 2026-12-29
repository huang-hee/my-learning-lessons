"""配图：演练用的四个部分，谁给谁发请求，谁读谁的数据。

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

NAME = os.path.join(HERE, "lab")

d = Diagram("演练的环境", "代理决定每个会话去哪个版本，也记下每个请求的结果", scheme="macaron")

users = d.box(20, 150, 150, 80, "用户请求", "每秒 100 个", role="peach")
proxy = d.box(290, 150, 200, 80, "proxy.ts", "按会话分版本，记 Sample", role="key", sub_color=d.t.bg)
v1 = d.box(620, 110, 170, 70, "v1 进程", "service.ts", role="mint")
v2 = d.box(620, 220, 170, 70, "v2 进程", "service.ts", role="apricot")
drill = d.box(290, 360, 200, 80, "runDrill", "放量、判定、切回", role="lav")

d.edge(users, proxy, "POST", src="R", dst="L")
d.edge(proxy, v1, src="R", dst="L", points=[(555, 190), (555, 145)])
d.edge(proxy, v2, src="R", dst="L", points=[(555, 190), (555, 255)])
d.line(350, 230, 350, 360, arrow="block")
d.text(226, 282, 118, 26, "samples()", size=15, align="right")
d.line(430, 360, 430, 230, arrow="block")
d.text(438, 282, 118, 26, "setPercent()", size=15)
d.edge(drill, v2, src="R", dst="B", points=[(705, 400)], dashed=True)
d.text(510, 408, 190, 26, "start、inject、stop", size=15)

d.footer(20, 476, "读图：实线是 HTTP 和函数调用，虚线走父子进程的消息通道，网络上碰不到它。", w=780)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
