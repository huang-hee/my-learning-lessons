"""配图：同一个枚举值，四种表示各写出什么 JSON。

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
NAME = os.path.join(HERE, "enum-tagging")

d = Diagram("读的人怎样认出是哪个变体", "Checked { limit: 650 } 在四种表示下的 JSON，深色块是判断变体的依据", scheme="macaron")

ROWS = [
    ("默认", "不写属性", [("Checked", True), ("limit: 650", False)], "看外层唯一的键"),
    ("tag", 'tag = "type"', [('type: "Checked"', True), ("limit: 650", False)], "看 type，字段平铺"),
    ("tag + content", 'content = "data"', [('type: "Checked"', True), ("data: { limit: 650 }", False)], "看 type，再读 data"),
    ("untagged", "untagged", [("limit: 650", False)], "没有标记，按声明顺序逐个试"),
]
y = 118
for name, attr, parts, how in ROWS:
    d.group(40, y, 760, 104)
    d.text(58, y + 24, 160, 26, name, size=17, bold=True)
    d.text(58, y + 54, 160, 24, attr, size=14, color=d.t.muted)
    x = 216
    for label, key in parts:
        w = 160 if key else (190 if "data" in label else 130)
        d.box(x, y + 18, w, 40, label, role="key" if key else "mint", shape="square", bold=key, size=15)
        x += w + (0 if name == "默认" and key else 12)
    d.text(216, y + 66, 560, 26, how, size=15)
    y += 118

d.legend(40, y + 8, [("key", "判断变体的依据"), ("mint", "变体带的数据")])
d.footer(40, y + 40, "读图：有深色块，读一处就知道是哪个变体。没有深色块，只能靠数据的形状去猜。", w=760)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
