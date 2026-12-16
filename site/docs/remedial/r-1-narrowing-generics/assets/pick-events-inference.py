"""配图：pickEvents(events, 'tool.requested') 的返回类型怎样一步步算出来
（与 examples/types/generics.ts 的运行输出一致）。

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
NAME = os.path.join(HERE, "pick-events-inference")

d = Diagram(
    "pickEvents 的返回类型怎么算出来",
    "从实参推断 K，代入返回类型，再逐个成员挑选",
    scheme="macaron",
)

X, W, H = 40, 460, 72
call = d.box(X, 130, W, 60, "pickEvents(events, 'tool.requested')", None, role="key")
steps = [
    ("① 推断 K", "实参是字面量，K = 'tool.requested'"),
    ("② 检查约束 K extends EventType", "'tool.requested' 是 7 个事件名之一，通过"),
    ("③ 代入返回类型", "Extract<AgentEvent, { type: 'tool.requested' }>[]"),
    ("④ Extract 逐个成员判断", "能赋值给 { type: 'tool.requested' } 的留下"),
]
prev = call
ids = []
for i, (title, sub) in enumerate(steps):
    cur = d.box(X, 230 + i * 110, W, H, title, sub, role="lav")
    d.edge(prev, cur, src="B", dst="T")
    ids.append(cur)
    prev = cur
result = d.box(X, 230 + 4 * 110, W, 60, "⑤ 返回类型：ToolRequested[]", None, role="ok")
d.edge(prev, result, src="B", dst="T")

# 约束检查失败的分支
fail = d.box(560, 340, 300, H, "实参放宽成了 string", "约束检查不通过，直接报错", role="bad")
d.edge(ids[1], fail, src="R", dst="L")

# Extract 逐个成员的结果
members = [
    ("RunStarted", "bad"),
    ("MessageDelta", "bad"),
    ("ToolRequested", "ok"),
    ("ToolCompleted", "bad"),
    ("RunCompleted", "bad"),
    ("RunFailed", "bad"),
    ("RunCancelled", "bad"),
]
table = d.group(560, 466, 300, 260, "AgentEvent 的 7 个成员")
for i, (name, role) in enumerate(members):
    col, row = i % 2, i // 2
    d.box(576 + col * 140, 502 + row * 54, 128, 40, name, None, role=role, size=14)
d.edge(ids[3], table, src="R", dst="L", dashed=True)

d.legend(
    40,
    760,
    [
        ("key", "调用"),
        ("lav", "推导的一步"),
        ("ok", "保留"),
        ("bad", "去掉或报错"),
        ("edge-dashed", "展开第 ④ 步"),
    ],
)
d.footer(40, 792, "读图：左列从上往下是编译器的推导顺序；右下是第 ④ 步对每个成员的判断结果。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
