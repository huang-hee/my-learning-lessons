"""配图：条件类型遇到联合时拆开、逐个成员计算、再合并
（与 examples/types/conditional.ts 的运行输出一致）。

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
NAME = os.path.join(HERE, "distributive")

d = Diagram(
    "OnlyRequested<AgentEvent> 怎么算",
    "E extends { type: 'tool.requested' } ? E : never",
    scheme="macaron",
)

whole = d.box(40, 330, 200, 90, "OnlyRequested", "<AgentEvent>", role="key")

members = [
    ("RunStarted", "never"),
    ("MessageDelta", "never"),
    ("ToolRequested", "ToolRequested"),
    ("ToolCompleted", "never"),
    ("RunCompleted", "never"),
    ("RunFailed", "never"),
    ("RunCancelled", "never"),
]
merged = d.box(700, 330, 180, 90, "合并", "ToolRequested", role="ok")
for i, (name, result) in enumerate(members):
    y = 130 + i * 70
    keep = result != "never"
    src = d.box(310, y, 190, 50, name, None, role="lav", size=15)
    out = d.box(
        540, y, 120, 50, result if keep else "never", None, role="ok" if keep else "bad", size=15
    )
    d.edge(whole, src, src="R", dst="L")
    d.edge(src, out, src="R", dst="L")
    d.edge(out, merged, src="R", dst="L", dashed=not keep)

d.band(40, 640, 840, 70, "不拆开", "两边套方括号")
d.text(
    190,
    650,
    680,
    50,
    "[E] extends [{ type: 'tool.requested' }]：AgentEvent 作为整体判断，6 个成员的 type 不对，整体不能赋值，结果是 never",
    size=14,
)

d.legend(
    40,
    740,
    [
        ("lav", "逐个代入的成员"),
        ("ok", "保留"),
        ("bad", "得到 never"),
        ("edge-dashed", "never 在联合里消失"),
    ],
)
d.footer(40, 772, "读图：左边整个联合进来，中间每个成员各算一次，右边把结果用 | 合起来。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
