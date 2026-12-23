"""配图：发送和回调各分成几个事务，等网络的那一段不在事务里。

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
NAME = os.path.join(HERE, "transactions")

d = Diagram("哪些写入在同一个事务里", "等网络的时候没有事务开着", scheme="macaron")
L, R = 40, 450
d.text(L, 104, 370, 28, "发送：我们告诉企业系统", size=16, bold=True, align="center")
d.text(R, 104, 370, 28, "回调：企业系统告诉我们", size=16, bold=True, align="center")
a1 = d.box(L, 142, 370, 76, "事务一：决定", "改状态、写 outbox、记审计", role="mint")
a2 = d.box(L, 262, 370, 76, "事务二：领取", "次数加一，租约内别人领不到", role="mint")
a3 = d.box(L, 382, 370, 76, "调用企业系统", "最多等 2 秒，不开事务", role="apricot", dashed=True)
a4 = d.box(L, 502, 370, 76, "事务三：写结局", "outbox、同步状态、审计", role="mint")
for s, t in ((a1, a2), (a2, a3), (a3, a4)):
    d.edge(s, t, src="B", dst="T")
b1 = d.box(R, 142, 370, 76, "验签，再解析", "不查数据库", role="apricot", dashed=True)
b2 = d.box(R, 262, 370, 76, "事务一：收下", "写 inbox，事件编号是主键", role="mint")
b3 = d.box(R, 382, 370, 76, "回答 202", "对方的等待到此结束", role="apricot", dashed=True)
b4 = d.box(R, 502, 370, 76, "事务二：处理", "锁住一条，改同步状态、记审计、标记处理过", role="mint")
d.edge(b1, b2, src="B", dst="T")
d.edge(b2, b3, src="B", dst="T")
d.edge(b3, b4, src="B", dst="T", dashed=True)
d.text(L, 588, 370, 48, "死在领取之后：租约到期重新领，\n带同一个幂等键再发一次。", size=14, align="center")
d.text(R, 588, 370, 48, "死在回答之后：事件在 inbox 里，\n重启以后接着处理。", size=14, align="center")
d.text(40, 650, 780, 26, "读图：绿色是数据库事务，黄色虚线框不开事务。虚线箭头表示后台线程过一会儿才做。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
