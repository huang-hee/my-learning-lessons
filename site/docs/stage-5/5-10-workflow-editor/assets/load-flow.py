"""一段文字怎样变成画布上的图：打开、草稿、粘贴共用一套读法。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(node_size=17, sub_size=15, edge_label_size=15)
output = Path(__file__).with_suffix("")
diagram = Diagram("一段文字怎样变成画布上的图", "三个来源走同一套检查，收下以后的做法不同", scheme="macaron")

sources = [("服务端的版本", 60), ("本机的草稿", 290), ("剪贴板", 520)]
tops = [diagram.box(x, 110, 200, 48, title, role="peach", shape="pill") for title, x in sources]
stages = [
    ("解析 JSON", "语法不对，到此为止", 206),
    ("升级到第 2 版", "比第 2 版还新，到此为止", 292),
    ("检查节点和连线", "端口、类型、重复、条数，最后查一次环", 378),
]
group = diagram.group(180, 186, 420, 272, None)
boxes = [diagram.box(210, y, 360, 62, title, sub, role="lav") for title, sub, y in stages]
diagram.edge(tops[0], boxes[0], src="B", dst="T")
diagram.edge(tops[1], boxes[0], src="B", dst="T")
diagram.edge(tops[2], boxes[0], src="B", dst="T")
diagram.edge(boxes[0], boxes[1], src="B", dst="T")
diagram.edge(boxes[1], boxes[2], src="B", dst="T")

opened = diagram.box(60, 520, 300, 66, "打开：换掉整张图", "历史从空的开始", role="mint")
pasted = diagram.box(420, 520, 300, 66, "粘贴：换编号再放进来", "经过 change，历史多一步", role="mint")
diagram.edge(boxes[2], opened, "全部合格", src="B", dst="T")
diagram.edge(boxes[2], pasted, "全部合格", src="B", dst="T")
bad = diagram.box(640, 292, 150, 62, "整份不收", "说明是哪一处", role="bad")
for box in boxes:
    diagram.edge(box, bad, src="R", dst="L" if box is boxes[1] else ("T" if box is boxes[0] else "B"))

diagram.save(str(output.with_suffix(".drawio")))
diagram.export(
    str(output.with_suffix(".drawio")), str(output.with_suffix(".png")), scale=diagram.scale_for(4000)
)
