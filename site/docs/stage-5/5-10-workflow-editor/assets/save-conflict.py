"""两个人从同一版改起，后保存的那个带着旧版本号。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(node_size=17, sub_size=15, edge_label_size=15)
output = Path(__file__).with_suffix("")
diagram = Diagram("保存时带上从哪一版改来的", "服务端比较版本号，不一样就不写", scheme="macaron")

left, middle, right = 60, 320, 580
width = 200
heads = [
    diagram.box(left, 110, width, 48, "你的页面", role="peach"),
    diagram.box(middle, 110, width, 48, "服务端", role="lav"),
    diagram.box(right, 110, width, 48, "同事的页面", role="apricot"),
]
bottom = 640
for x in (left, middle, right):
    diagram.line(x + width / 2, 158, x + width / 2, bottom, dashed=True)

mine, server, other = left + width / 2, middle + width / 2, right + width / 2


def message(start, end, y, label, dashed=False):
    diagram.line(start, y, end, y, arrow="block", dashed=dashed)
    x = min(start, end) + 14
    diagram.text(x, y - 27, abs(end - start) - 28, 24, label, size=15, align="center")


message(server, mine, 206, "打开：第 1 版", dashed=True)
message(server, other, 206, "打开：第 1 版", dashed=True)
message(other, server, 270, "保存，基于第 1 版")
diagram.box(middle + 10, 290, width - 20, 44, "1 = 1，写成第 2 版", role="mint", size=15)
message(server, other, 368, "已保存为第 2 版", dashed=True)
message(mine, server, 432, "保存，基于第 1 版")
diagram.box(middle + 10, 452, width - 20, 44, "1 ≠ 2，不写", role="bad", size=15)
message(server, mine, 530, "现在是第 2 版", dashed=True)
diagram.box(left - 20, 554, width + 40, 66, "问人用哪一份", "换成对方的，或用我的覆盖", role="key", size=16)

diagram.save(str(output.with_suffix(".drawio")))
diagram.export(
    str(output.with_suffix(".drawio")), str(output.with_suffix(".png")), scale=diagram.scale_for(4000)
)
