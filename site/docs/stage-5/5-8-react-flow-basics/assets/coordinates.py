"""窗口坐标、画布内像素和流程坐标的换算。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(node_size=17, sub_size=14, edge_label_size=15)
output = Path(__file__).with_suffix("")
diagram = Diagram("同一个点的三套坐标", "窗口 (340, 200) 换算成流程坐标 (60, 50)", scheme="macaron")

# 窗口左上角画在 (40, 110)，1 像素画成 1.6
S = 1.6
OX, OY = 40, 110


def at(x: float, y: float) -> tuple[float, float]:
    return OX + x * S, OY + y * S


wx, wy = at(0, 0)
diagram.rect(wx, wy, 440 * S, 270 * S, "#fbfaf7", "#b9b4c7", "strokeWidth=2;")
diagram.text(wx + 14, wy + 8, 260, 26, "浏览器窗口", size=17, bold=True)
cx, cy = at(180, 120)
diagram.rect(cx, cy, 250 * S, 140 * S, "#e8f1fb", "#7d9cc4", "strokeWidth=2;")
diagram.text(cx + 250 * S - 214, cy + 140 * S - 34, 200, 26, "画布", size=17, bold=True, align="right")

# 流程坐标的原点和两条轴
fx, fy = at(220, 100)
diagram.line(fx, fy, fx + 200 * S, fy, color="#c0823f", width=2, arrow="block")
diagram.line(fx, fy, fx, fy + 150 * S, color="#c0823f", width=2, arrow="block")
diagram.text(fx + 8, fy - 32, 330, 26, "流程坐标的原点，缩放 2 倍", size=16, color="#9a5f20", bold=True)

# 点击位置
px, py = at(340, 200)
diagram.line(px, fy, px, py, color="#c0823f", width=1.5, dashed=True)
diagram.line(fx, py, px, py, color="#c0823f", width=1.5, dashed=True)
diagram.vertex("", "ellipse;fillColor=#b8443c;strokeColor=#ffffff;strokeWidth=2;", px - 9, py - 9, 18, 18)
diagram.text(px + 14, py - 14, 130, 28, "点击位置", size=17, bold=True, color="#8d322b")

# 两段偏移
diagram.line(wx, cy + 60, cx, cy + 60, color="#7d9cc4", width=2, arrow="block")
diagram.text(wx + 20, cy + 66, 250, 26, "画布离窗口左边 180", size=16)
diagram.line(cx, cy + 170, fx, cy + 170, color="#c0823f", width=2, arrow="block")
diagram.text(cx - 210, cy + 157, 200, 26, "平移 x = 40", size=16, align="right")

rows = [
    ("窗口坐标", "clientX、clientY", "(340, 200)", "peach"),
    ("画布内像素", "减去画布的左上角 (180, 120)", "(160, 80)", "lav"),
    ("流程坐标", "减平移 (40, -20)，除以 2", "(60, 50)", "apricot"),
]
y = at(0, 270)[1] + 30
previous = None
for index, (name, how, value, role) in enumerate(rows):
    box = diagram.box(OX + index * 240, y, 224, 104, value, f"{name}\n{how}", role=role)
    if previous:
        diagram.edge(previous, box)
    previous = box
diagram.save(str(output.with_suffix(".drawio")))
diagram.export(
    str(output.with_suffix(".drawio")), str(output.with_suffix(".png")), scale=diagram.scale_for(4000)
)
