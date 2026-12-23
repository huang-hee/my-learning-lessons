"""配图：中间件一层包一层：请求从外往里，响应从里往外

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

d = Diagram("请求从外往里走，响应从里往外走", "对应这一节要写的服务：withRequestID(logAndRecover(mux))", scheme="macaron")
LAYERS = [
    ("lav", "withRequestID", "取出或生成请求 ID，写进响应头和 ctx", "不用再做什么"),
    ("mint", "logAndRecover", "记下开始时间，换上能记状态码的 w", "接住 panic，记一行日志"),
    ("apricot", "ServeMux", "按方法和路径选处理函数，没有就 404 或 405", "不用再做什么"),
]
X, TOP, W, STEP, H = 40, 150, 720, 62, 480
for i, (role, name, before, after) in enumerate(LAYERS):
    x, y, w, h = X + i * 26, TOP + i * STEP, W - i * 52, H - i * 2 * STEP
    d.rect(x, y, w, h, d.t.fill(role), d.t.stroke(role), "rounded=1;arcSize=4;")
    d.text(x + 18, y + 6, 150, STEP - 12, name, size=16, bold=True)
    d.text(x + 170, y + 6, 330, STEP - 12, before, size=14)
    d.text(x + 170, y + h - STEP + 6, 330, STEP - 12, after, size=14)
hy = TOP + 3 * STEP
d.box(X + 78 + 20, hy + 8, 524, H - 6 * STEP - 16, "处理函数 chat", "读请求体，调用模型，写响应", role="key", size=17)
ax = X + 590
d.line(ax, TOP - 34, ax, hy + 8, arrow="block", width=2.5)
d.line(ax, TOP + H - 3 * STEP - 8, ax, TOP + H + 34, arrow="block", width=2.5)
d.text(ax - 190, TOP - 40, 180, 24, "请求进来", size=15, bold=True, align="right")
d.text(ax - 190, TOP + H + 12, 180, 24, "响应出去", size=15, bold=True, align="right")
d.footer(40, TOP + H + 52, "读图：每层上半条是调用 next 之前做的事，下半条是 next 返回之后做的事。", w=740)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
