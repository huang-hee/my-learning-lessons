"""配图：对端掉线但连接没关（半开）时，心跳怎样在几秒内发现，没有心跳时要等多久。

时间与判题「心跳」那一条一致：心跳间隔 1 秒，超时 3 秒。
依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=15, band_size=16)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "heartbeat-timeline")

d = Diagram("半开连接靠心跳发现", "心跳间隔 1 秒、超时 3 秒：对端在 2.5 秒掉线", scheme="macaron")

X0, SEC = 190, 100  # 0 秒的位置、每秒的宽度
LABEL_W = 140


def at(seconds: float) -> float:
    return X0 + seconds * SEC


# 时间轴
AXIS_Y = 120
d.line(at(0), AXIS_Y, at(6.3), AXIS_Y, arrow="block", color=d.t.stroke("ext"), width=1)
for s in range(7):
    d.text(at(s) - 20, AXIS_Y - 26, 40, 20, f"{s} 秒", size=13, color=d.t.muted, align="center")

ROWS = [("客户端发出", 150), ("服务端回应", 230), ("客户端判断", 310)]
for label, y in ROWS:
    d.band(40, y, at(6.3) - 40, 64, label, label_w=LABEL_W)

for s in (1, 2, 3, 4, 5):
    d.box(at(s) - 26, 166, 52, 32, "ping", role="lav", size=14)
for s in (1, 2):
    d.box(at(s) - 26, 246, 52, 32, "pong", role="mint", size=14)

# 对端掉线的时刻
d.line(at(2.5), 140, at(2.5), 384, dashed=True, color=d.t.stroke("bad"), width=2)
d.text(at(2.5) + 6, 290 - 0, 120, 20, "对端掉线", size=14, color=d.t.font("bad"), bold=True)

# 最后一次收到消息到超时
d.box(at(2), 322, at(5) - at(2), 40, "3 秒没收到任何消息", role="apricot", size=14)
d.box(at(5) + 6, 318, at(6.3) - at(5) - 6, 48, "判定断线", "开始重连", role="key", size=14)

d.box(
    40,
    410,
    at(6.3) - 40,
    132,
    "没有心跳会怎样",
    "客户端不发东西、也收不到东西，TCP 不会察觉对端没了，close 事件迟迟不来，\n"
    "state 一直是 open。TCP keepalive 按规范默认关闭，开启后默认空闲 2 小时才开始探测。\n"
    "5 秒发现，还是按默认设置两个小时后才开始探测，差别就在应用层的心跳。",
    role="note",
    align="left",
    extra="spacingLeft=20;",
)
d.legend(40, 562, [("lav", "心跳消息"), ("mint", "回应"), ("apricot", "等待超时"), ("key", "判定断线")])
d.footer(40, 592, "读图：横轴是时间；虚线是对端掉线的时刻，之后发出的 ping 都没有回应。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
