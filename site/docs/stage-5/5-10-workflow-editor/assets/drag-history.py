"""一次拖动里，画布状态和撤销历史各变几次。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(node_size=17, sub_size=15, edge_label_size=15)
output = Path(__file__).with_suffix("")
diagram = Diagram("把「核对地区」从 x=0 拖到 x=30", "画布变四次，历史只多一步", scheme="macaron")

columns = [(60, 180, "画布报来的变更"), (280, 180, "nodes 里的位置"), (500, 300, "history")]
for x, width, title in columns:
    diagram.text(x, 104, width, 30, title, size=17, bold=True, align="center")

rows = [
    ("按下，移动", "dragging: true", "x = 10", "past: []", "dragStart = x=0 的图", "lav"),
    ("继续移动", "dragging: true", "x = 20", "past: []", "dragStart 不变", "lav"),
    ("继续移动", "dragging: true", "x = 30", "past: []", "dragStart 不变", "lav"),
    ("松手", "dragging: false", "x = 30", "past: [ x=0 的图 ]", "去掉 dragStart，清空 future", "mint"),
]
previous = None
for index, (event, flag, position, past, note, role) in enumerate(rows):
    y = 146 + index * 96
    left = diagram.box(60, y, 180, 64, event, flag, role="peach")
    middle = diagram.box(280, y, 180, 64, position, role="apricot")
    right = diagram.box(500, y, 300, 64, past, note, role=role)
    diagram.edge(left, middle, src="R", dst="L")
    diagram.edge(middle, right, src="R", dst="L")
    if previous:
        diagram.edge(previous, left, src="B", dst="T")
    previous = left

diagram.save(str(output.with_suffix(".drawio")))
diagram.export(
    str(output.with_suffix(".drawio")), str(output.with_suffix(".png")), scale=diagram.scale_for(4000)
)
