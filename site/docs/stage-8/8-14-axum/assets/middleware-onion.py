"""配图：四个请求各走到洋葱的哪一层，响应又怎样原路返回。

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
NAME = os.path.join(HERE, "middleware-onion")

d = Diagram("请求走到哪一层，就从哪一层返回", "外层总能看到最后的响应，里层不一定会运行", scheme="macaron")

REQ_X, REQ_W, H = 40, 158, 56
TOP = 116

# 三层依次套在一起，鉴权只罩住前三行
d.group(262, TOP, 598, 462, "编号与日志 track", stroke=d.t.border, label_size=16)
d.group(384, TOP + 44, 460, 312, "鉴权 require_bearer", fill=d.t.bg, stroke=d.t.border, label_size=16)
d.group(512, TOP + 88, 316, 172, "提取器 Path、Preview", stroke=d.t.border, label_size=16)

ROWS = [
    ("凭据和正文都对", None, "处理函数", "200", 680, 130, "mint", TOP + 124),
    ("正文写错", None, "拒绝", "400 + fields", 530, 130, "peach", TOP + 192),
    ("没带凭据", None, "拒绝", "401 + 提示", 400, 100, "peach", TOP + 280),
    ("地址不存在", None, "not_found", "404", 400, 130, "peach", TOP + 380),
]
for title, sub, end, status, x, w, role, y in ROWS:
    request = d.box(REQ_X, y, REQ_W, H, title, sub, role="lav")
    reply = d.box(x, y, w, H, end, status, role=role)
    d.edge(request, reply, src=(1, 0.3), dst=(0, 0.3), key=True)
    d.edge(reply, request, src=(0, 0.75), dst=(1, 0.75), dashed=True)

d.legend(40, 596, [("lav", "请求"), ("mint", "成功的响应"), ("peach", "提前返回的响应")])
d.footer(40, 630, "读图：实线是请求往里走，虚线是响应往外走。四条虚线都穿过最外层，所以每个响应都有编号和日志。", w=820)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
