"""配图：httptest 的两种用法各自经过哪些部分。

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
NAME = os.path.join(HERE, "httptest-paths")

d = Diagram("NewRecorder 直接调用处理函数，NewServer 走真实的网络", "测自己的接口多半用第一种，测客户端、超时、断开用第二种", scheme="macaron")

d.text(40, 116, 700, 26, "httptest.NewRecorder：没有端口，没有连接", size=16, bold=True)
t1 = d.box(40, 150, 190, 70, "测试", "NewRequest 造请求", role="peach")
h1 = d.box(300, 150, 190, 70, "处理函数", "ServeHTTP(rec, req)", role="lav")
r1 = d.box(560, 150, 190, 70, "rec", "Code、Header、Body", role="mint")
d.edge(t1, h1, src="R", dst="L")
d.edge(h1, r1, src="R", dst="L")

d.text(40, 262, 700, 26, "httptest.NewServer：在 127.0.0.1 上开一个随机端口", size=16, bold=True)
t2 = d.box(40, 296, 190, 70, "测试", "调用被测的客户端函数", role="peach")
n2 = d.box(300, 296, 190, 70, "TCP 连接", "server.URL", role="key", sub_color=d.t.bg)
h2 = d.box(560, 296, 190, 70, "处理函数", "扮演别人的服务", role="lav")
d.edge(t2, n2, src="R", dst="L")
d.edge(n2, h2, src="R", dst="L")
d.edge(h2, t2, "响应、超时、断开都是真的", src="B", dst="B", points=[(655, 410), (135, 410)])

d.footer(40, 450, "读图：第一种没有客户端，也没有网络，所以量不到超时和断开。", w=720)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
