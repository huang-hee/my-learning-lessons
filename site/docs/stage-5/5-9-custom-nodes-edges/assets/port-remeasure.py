"""分支换位以后，画布记着的端口位置要重新量。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(node_size=17, sub_size=14, edge_label_size=15)
output = Path(__file__).with_suffix("")
diagram = Diagram("分支换位以后，连线接到哪里", "连线接的是「未超上限」", scheme="macaron")

W, STEP, TOP = 220, 320, 150
OLD, NEW = "#b8443c", "#147b75"


def card(index: int, caption: str, rows: list[str], end_row: int, color: str) -> None:
    x = 40 + index * STEP
    diagram.text(x, TOP - 42, W + 60, 30, caption, size=18, bold=True)
    diagram.rect(x, TOP, W, 160, "#ffffff", "#9aafbf", "rounded=1;arcSize=6;strokeWidth=2;")
    diagram.text(x + 16, TOP + 12, W - 32, 30, "条件分支", size=19, bold=True)
    for row, name in enumerate(rows):
        y = TOP + 78 + row * 46
        diagram.text(x + 16, y - 15, W - 46, 30, name, size=17, align="right")
        fill = NEW if name == "未超上限" else "#b9c4cc"
        diagram.vertex(
            "", f"ellipse;fillColor={fill};strokeColor=#ffffff;strokeWidth=2;", x + W - 9, y - 9, 18, 18
        )
    y = TOP + 78 + end_row * 46
    diagram.line(x + W + 12, y, x + W + 78, y, color=color, width=3)


card(0, "换位之前", ["超出上限", "未超上限"], 1, NEW)
card(1, "换位，画布没有重新量", ["未超上限", "超出上限"], 1, OLD)
card(2, "调用 updateNodeInternals", ["未超上限", "超出上限"], 0, NEW)
diagram.footer(40, TOP + 190, "卡片的高度没有变，画布收不到尺寸变化，仍按换位之前量到的位置画线。")
diagram.save(str(output.with_suffix(".drawio")))
diagram.export(
    str(output.with_suffix(".drawio")), str(output.with_suffix(".png")), scale=diagram.scale_for(4000)
)
