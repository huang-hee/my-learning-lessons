"""配图：每处理一种事件，剩下的类型就少一个；assert_never 检查最后有没有剩。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(title_size=24, node_size=18, sub_size=15, edge_label_size=15)

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = Diagram("每处理一种，类型就少一个", "event 在函数里每一处的类型，都是 mypy 推断出来的", scheme="macaron")

LEFT, RIGHT, W, H = 40, 440, 350, 56
STEP = 104
d.text(LEFT, 104, W, 26, "render：三种都处理了", size=18, bold=True, align="center")
d.text(RIGHT, 104, W, 26, "render_forgot：漏了 finish", size=18, bold=True, align="center")

START = "TextDelta | ToolStart | Finished"
columns = [
    (
        LEFT,
        [START, "ToolStart | Finished", "Finished", "Never"],
        ["处理 text 后返回", "处理 tool 后返回", "处理 finish 后返回"],
    ),
    (
        RIGHT,
        [START, "ToolStart | Finished", "Finished"],
        ["处理 text 后返回", "处理 tool 后返回"],
    ),
]
for x, types, handled in columns:
    boxes = [
        d.box(x + 10, 142 + i * STEP, W - 20, H, name, role="mint" if name == "Never" else "lav")
        for i, name in enumerate(types)
    ]
    for (a, b), label in zip(zip(boxes, boxes[1:], strict=False), handled, strict=True):
        d.edge(a, b, label=label, src="B", dst="T")
    end_y = 142 + 4 * STEP
    good = types[-1] == "Never"
    result = d.box(
        x + 10,
        end_y,
        W - 20,
        88,
        "assert_never(event)",
        "收到 Never，检查通过" if good else "收到 Finished，mypy 在这一行报错",
        role="mint" if good else "key",
    )
    d.edge(boxes[-1], result, src="B", dst="T")

d.legend(
    40,
    142 + 4 * STEP + 112,
    [("lav", "还没处理的类型"), ("mint", "没有剩下的"), ("key", "有剩下的，报错")],
)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
