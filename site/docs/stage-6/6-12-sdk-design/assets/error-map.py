"""配图：一次 SDK 调用走过的几步，停在哪一步就给哪一种错误码，能不能自动重试。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import SMALL, LessonDiagram, export

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "error-map")

d = LessonDiagram("停在哪一步，就给哪一种错误码", "左边从上往下是一次调用要走的几步，右边是停下时调用方得到的", scheme="macaron")
X, W, H, TOP, STEP = 60, 270, 70, 170, 118
EX, EW = 440, 220
RX = 700
steps = [
    ("检查参数和令牌", "还没有发请求", "invalid_input", "参数不合法", "不重试，改代码"),
    ("发出请求", "连接、等响应头、读完正文", "network", "连不上或中途断开", "读取自动重试"),
    ("时限和取消", "上一步随时可能被打断", "timeout / cancelled", "看 signal.reason 区分", "不重试"),
    ("看状态码", "先看状态，再看正文", "http", "带 status、serverCode", "读取遇到 429、502、503、\n504 自动重试，其余不重试"),
    ("检查内容", "逐个字段核对", "invalid_response", "说明里写出是哪个字段", "不重试，联系服务方"),
]
d.text(X, TOP - 44, W, 28, "走到哪一步", size=16, bold=True, align="center")
d.text(EX, TOP - 44, EW, 28, "错误码", size=16, bold=True, align="center")
d.text(RX, TOP - 44, 220, 28, "SDK 怎么做", size=16, bold=True)
previous = None
for i, (name, sub, code, detail, action) in enumerate(steps):
    y = TOP + i * STEP
    box = d.box(X, y, W, H, name, sub=sub, role="lav")
    error = d.box(EX, y, EW, H, code, sub=detail, role="bad")
    d.edge(box, error, src=(1, 0.5), dst=(0, 0.5))
    d.text(RX, y, 230, H, action, size=SMALL)
    if previous:
        d.edge(previous, box, src=(0.5, 1), dst=(0.5, 0))
    previous = box
y = TOP + len(steps) * STEP
result = d.box(X, y, W, H, "返回结果", sub="回答、拒答、原文或目录", role="mint")
d.edge(previous, result, src=(0.5, 1), dst=(0.5, 0))
d.text(X + W / 2 + 12, y - 38, 60, 26, "通过", size=SMALL)
d.text(EX, y, 480, H, "拒答也走到这里：没有答案是正常结果，不是错误。\n提问不管停在哪一步，都不自动重试。", size=SMALL)
d.footer(X, y + H + 24, "读图：横向箭头是停下，向下箭头是继续；六种错误码都装在同一个 SdkError 里。", w=860)
export(d, NAME)
