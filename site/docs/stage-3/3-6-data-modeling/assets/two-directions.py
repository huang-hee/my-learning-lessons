"""配图：请求进来和响应出去各过一次模型，字段名和值的类型在哪一步变。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(title_size=24, node_size=18, sub_size=15, edge_label_size=15)

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = Diagram(
    "进来一次，出去一次", "字段名和值的类型，只在模型这一层转换", scheme="macaron"
)

LEFT, RIGHT, W, H = 40, 440, 350, 84
STEP = 158
columns = [
    (
        LEFT,
        "请求进来：ChatRequest",
        [
            ("前端发来的 JSON 文本", '"maxSteps": 3, "sessionId": "0b8f…"', "ext"),
            ("ChatRequest 对象", "max_steps 是 int，session_id 是 UUID", "lav"),
            ("业务代码", "只用下划线命名的属性", "mint"),
        ],
        ["model_validate_json", "校验通过才有对象"],
    ),
    (
        RIGHT,
        "响应出去：SessionBody",
        [
            ("SessionRow 对象", "created_at 是 datetime，还带 owner_id", "mint"),
            ("SessionBody 对象", "只留声明过的字段，没有 owner_id", "lav"),
            ("发给前端的数据", '"createdAt": "2026-03-05T08:00:00Z"', "ext"),
        ],
        ["model_validate", "model_dump（mode、by_alias）"],
    ),
]
for x, title, items, labels in columns:
    d.text(x, 104, W, 26, title, size=18, bold=True, align="center")
    boxes = [
        d.box(x, 142 + i * STEP, W, H, name, sub, role=role)
        for i, (name, sub, role) in enumerate(items)
    ]
    for a, b, label in zip(boxes[:-1], boxes[1:], labels, strict=True):
        d.edge(a, b, label=label, src="B", dst="T")

d.legend(
    40,
    142 + 2 * STEP + H + 24,
    [("ext", "camelCase 的 JSON"), ("lav", "Pydantic 模型"), ("mint", "服务内部的对象")],
)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
