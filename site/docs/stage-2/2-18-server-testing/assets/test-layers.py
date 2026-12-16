"""配图：服务端的三种测试，各从哪里进、哪些是真的、能发现本节的哪几种错误。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=13, edge_label_size=13, band_size=16)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "test-layers")

d = Diagram("服务端的三种测试", "各管一段：单元测规则，集成测数据库，契约测接口的形状", scheme="macaron")

X, W, LABEL_W = 40, 940, 170
COLS = [(X + LABEL_W + 20, 240), (X + LABEL_W + 275, 240), (X + LABEL_W + 530, 240)]
for (cx, cw), head in zip(COLS, ["从哪里进", "真的 / 假的", "本节能发现的错误"], strict=True):
    d.text(cx, 104, cw, 24, head, size=15, bold=True, align="center")

rows = [
    (
        "单元测试",
        "unit.test.ts",
        "mint",
        [
            ("直接调服务层", "createSessionService"),
            ("存储、时钟、编号是假的", "内存版存储，结果每次一样"),
            ("翻页漏一个、读到别人的", "业务规则写错"),
        ],
    ),
    (
        "集成测试",
        "integration.test.ts",
        "lav",
        [
            ("从 HTTP 进，到库里查", "app.inject + pool.query"),
            ("PostgreSQL 是真的", "每个测试一个新用户"),
            ("事务没回滚、重复写两次", "时间没带时区"),
        ],
    ),
    (
        "契约测试",
        "contract.test.ts",
        "peach",
        [
            ("从 HTTP 进，只看响应", "状态码 + 响应体"),
            ("对照 spec/ 里的规格", "JSON Schema 由规格说了算"),
            ("字段改名、状态码改变", "错误格式变了"),
        ],
    ),
]
Y0, H, GAP = 136, 96, 16
for i, (label, sub, role, cells) in enumerate(rows):
    y = Y0 + i * (H + GAP)
    d.band(X, y, W, H, label, sub, label_w=LABEL_W)
    for (cx, cw), (title, detail) in zip(COLS, cells, strict=True):
        d.box(cx, y + 14, cw, H - 28, title, detail, role=role)

bottom = Y0 + len(rows) * (H + GAP)
d.legend(X, bottom + 8, [("mint", "只测业务规则"), ("lav", "连着真的数据库"), ("peach", "对照规格")])
d.footer(X, bottom + 40, "读图：一种错误由最便宜、最能定位它的那一层负责；三层合起来，8 种错误都有人管。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
