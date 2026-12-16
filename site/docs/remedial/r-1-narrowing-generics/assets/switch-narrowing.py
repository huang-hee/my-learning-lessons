"""配图：switch (event.type) 的每个分支里，event 被收窄成 AgentEvent 的哪些成员
（与 examples/types/switch-narrowing.ts 的运行输出一致）。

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
NAME = os.path.join(HERE, "switch-narrowing")

d = Diagram(
    "switch 的每个分支里，event 是什么", "每个 case 从联合里排除一部分成员", scheme="macaron"
)

union = d.box(
    40,
    130,
    840,
    96,
    "event: AgentEvent（7 个成员）",
    "RunStarted · MessageDelta · ToolRequested · ToolCompleted\nRunCompleted · RunFailed · RunCancelled",
    role="lav",
)
switch = d.box(330, 280, 260, 60, "switch (event.type)", None, role="key")
d.edge(union, switch, src="B", dst="T")

COL_W = 260
cols = [40, 330, 620]
delta = d.box(cols[0], 400, COL_W, 100, "case 'message.delta'", "MessageDelta", role="mint")
finished = d.box(
    cols[1],
    400,
    COL_W,
    100,
    "case 三种终态",
    "RunCompleted | RunFailed\n| RunCancelled",
    role="peach",
)
others = d.box(
    cols[2],
    400,
    COL_W,
    100,
    "default",
    "RunStarted | ToolRequested\n| ToolCompleted",
    role="apricot",
)
d.edge(switch, delta, src="L", dst="T")
d.edge(switch, finished, src="B", dst="T")
d.edge(switch, others, src="R", dst="T")

left = d.box(cols[2], 560, COL_W, 80, "再排除两个 tool 事件", "RunStarted", role="apricot")
d.edge(others, left, src="B", dst="T")
d.sticky(
    40,
    560,
    550,
    80,
    "7 种都写成 case 时，default 里一个成员也不剩：event 的类型是 never。\n这就是 assertNever(event) 能通过的条件。",
    role="note",
    size=14,
)

d.legend(
    40,
    680,
    [
        ("lav", "收窄前"),
        ("key", "判断"),
        ("mint", "单个成员"),
        ("peach", "几个成员"),
        ("apricot", "剩下的成员"),
    ],
)
d.footer(40, 712, "读图：卡片的大字是分支，小字是这个分支里 event 的类型。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
