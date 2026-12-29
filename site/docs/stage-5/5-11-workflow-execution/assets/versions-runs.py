"""两版定义，三次运行：每次运行绑定一版，重试沿用原来那版。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(node_size=17, sub_size=15, edge_label_size=15)
output = Path(__file__).with_suffix("")
diagram = Diagram("每次运行绑定一版定义", "发布第 2 版，不影响第 1 版的运行", scheme="macaron")

left, right = 60, 520
width, height = 260, 84
rows = (150, 300, 450)
diagram.text(left, 108, width, 28, "发布的定义", size=17, align="center")
diagram.text(right, 108, width, 28, "运行", size=17, align="center")
first = diagram.box(left, rows[0], width, height, "第 1 版", "金额上限 650", role="lav")
second = diagram.box(left, rows[2], width, height, "第 2 版", "金额上限 800", role="lav")
failed = diagram.box(right, rows[0], width, height, "run_1　失败", "地区表里没有这个城市", role="bad")
again = diagram.box(right, rows[1], width, height, "run_2　已完成", "沿用做完的步骤", role="mint")
newer = diagram.box(right, rows[2], width, height, "run_3　已完成", "全部重新执行", role="mint")
diagram.edge(failed, first, "绑定", src=(0, 0.5), dst=(1, 0.5))
diagram.edge(again, first, "绑定", src=(0, 0.5), dst=(1, 0.85))
diagram.edge(newer, second, "绑定", src=(0, 0.5), dst=(1, 0.5))
diagram.edge(again, failed, "retry_of", src=(0.5, 0), dst=(0.5, 1))

diagram.save(str(output.with_suffix(".drawio")))
diagram.export(
    str(output.with_suffix(".drawio")), str(output.with_suffix(".png")), scale=diagram.scale_for(4000)
)
