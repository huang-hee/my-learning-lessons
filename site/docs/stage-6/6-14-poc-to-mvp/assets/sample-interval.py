"""配图：样本里都是 90% 可用，件数不同，真实可用率的范围有多宽。"""

from math import sqrt
from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=19, sub_size=16, edge_label_size=16)
d = Diagram("件数越多，能说的话越准", "样本里都是 90% 可用，横条是真实可用率的大致范围（95% 的把握）", scheme="macaron")

LEFT, RIGHT, LOW, HIGH = 170, 600, 60, 100


def at(percent: float) -> float:
    return LEFT + (percent - LOW) / (HIGH - LOW) * (RIGHT - LEFT)


def wilson(usable: float, total: int) -> tuple[float, float]:
    z, rate = 1.96, usable / total
    spread = 1 + z * z / total
    center = (rate + z * z / (2 * total)) / spread
    half = z * sqrt(rate * (1 - rate) / total + z * z / (4 * total * total)) / spread
    return 100 * (center - half), 100 * (center + half)


TOP, GAP = 156, 66
d.text(640, TOP - 44, 140, 26, "真实可用率", size=17)
totals = [20, 40, 100, 200, 400]
bottom = TOP + GAP * len(totals)
for percent in (60, 70, 80, 90, 100):
    d.line(at(percent), TOP - 12, at(percent), bottom, dashed=percent != 90, width=2 if percent == 90 else 1)
    d.text(at(percent) - 40, TOP - 44, 80, 26, f"{percent}%", size=17, align="center", bold=percent == 90)

for index, total in enumerate(totals):
    y = TOP + index * GAP
    low, high = wilson(total * 0.9, total)
    d.text(40, y + 8, 118, 34, f"{total * 9 // 10}/{total}", size=19, bold=True, align="right")
    d.box(at(low), y + 6, at(high) - at(low), 38, " ", role="key" if total == 20 else "lav")
    d.text(640, y + 10, 140, 30, f"{low:.1f}%～{high:.1f}%", size=18)

d.footer(40, bottom + 18, "读图：18/20 的横条盖住了 70%～97%，这个结果同时适合很好的和不合格的产品。", w=740)

name = Path(__file__).with_suffix("")
d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4100))
