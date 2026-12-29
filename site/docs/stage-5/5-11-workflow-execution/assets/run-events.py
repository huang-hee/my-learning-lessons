"""打开页面、断线重连、运行结束时，页面和服务端各发了什么。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(node_size=17, sub_size=15, edge_label_size=15)
output = Path(__file__).with_suffix("")
diagram = Diagram("一次运行，页面怎样跟上", "先取快照，再从 last_seq 接着收事件", scheme="macaron")

left, middle, right = 60, 340, 620
width = 200
diagram.box(left, 110, width, 48, "页面", role="peach")
diagram.box(middle, 110, width, 48, "服务端", role="lav")
diagram.box(right, 110, width, 48, "执行器", role="apricot")
bottom = 900
for x in (left, middle, right):
    diagram.line(x + width / 2, 158, x + width / 2, bottom, dashed=True)

page, server, engine = left + width / 2, middle + width / 2, right + width / 2


def message(start, end, y, label, dashed=False):
    diagram.line(start, y, end, y, arrow="block", dashed=dashed)
    x = min(start, end) + 10
    diagram.text(x, y - 27, abs(end - start) - 20, 24, label, size=15, align="center")


message(engine, server, 206, "事件 1～5，存下来")
message(page, server, 260, "取这次运行的快照")
message(server, page, 314, "状态，last_seq = 5", dashed=True)
message(engine, server, 368, "事件 6")
message(page, server, 422, "接 after=5 的事件")
message(server, page, 476, "事件 6", dashed=True)
diagram.box(left + 10, 500, width - 20, 44, "断线", role="bad", size=16)
message(engine, server, 540, "事件 7～11")
message(page, server, 594, "重连，最后收到 6")
message(server, page, 648, "事件 7～11", dashed=True)
message(engine, server, 702, "事件 12、13")
message(server, page, 756, "12、13（run.completed）", dashed=True)
diagram.box(left - 20, 790, width + 40, 66, "关掉连接", "后面不会再有事件", role="key", size=16)

diagram.save(str(output.with_suffix(".drawio")))
diagram.export(
    str(output.with_suffix(".drawio")), str(output.with_suffix(".png")), scale=diagram.scale_for(4000)
)
