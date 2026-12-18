"""比较第 4.11 节示例里的窗口，横轴是原文的 Python 码点坐标。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=30, subtitle_size=18, node_size=17, band_size=19)

NAME = Path(__file__).with_name("chunk-boundaries")
diagram = Diagram("三种切分怎么放边界", "同一份差旅制度，块的上限都是 50 个码点", scheme="macaron")

LEFT, START_X, SCALE, RIGHT = 40, 160, 4.6, 765


def x(position: int) -> float:
    return START_X + position * SCALE


def spans(y: int, bounds: list[tuple[int, int]], role: str, size: int = 25) -> None:
    for start, stop in bounds:
        diagram.box(x(start) + 1, y, x(stop) - x(start) - 2, size, "", role=role)


diagram.text(LEFT, 106, 110, 32, "原文坐标", bold=True, size=18)
diagram.line(x(0), 140, x(128), 140, color=diagram.t.line, width=1)
for p in (0, 22, 50, 78, 100, 128):
    diagram.text(x(p) - 23, 107, 46, 25, str(p), size=17, align="center")
    diagram.line(x(p), 136, x(p), 143, color=diagram.t.line, width=1)

diagram.band(LEFT, 154, RIGHT - LEFT, 55, "章节", label_w=98)
for start, stop, label in [
    (0, 22, "制度标题"),
    (22, 78, "住宿标准"),
    (78, 128, "报销期限"),
]:
    diagram.box(x(start) + 1, 162, x(stop) - x(start) - 2, 39, label, role="lav")

diagram.band(LEFT, 219, RIGHT - LEFT, 44, "证据", label_w=98)
diagram.box(x(40), 227, x(55) - x(40), 27, "", role="key")
diagram.text(x(55) + 8, 225, 260, 31, "住宿金额 [40,55)", size=18)

diagram.band(LEFT, 273, RIGHT - LEFT, 48, "定长", label_w=98)
spans(284, [(0, 50), (50, 100), (100, 128)], "peach")

diagram.band(LEFT, 331, RIGHT - LEFT, 72, "重叠", label_w=98)
spans(339, [(0, 50), (68, 118)], "peach")
spans(369, [(34, 84), (102, 128)], "peach")

diagram.band(LEFT, 413, RIGHT - LEFT, 48, "结构", label_w=98)
spans(424, [(0, 22), (22, 72), (72, 78), (78, 128)], "peach")

diagram.text(
    LEFT,
    472,
    RIGHT - LEFT,
    32,
    "定长在第 50 位切开金额；重叠和结构各有一块能完整盖住它。",
    size=18,
    color=diagram.t.text,
)
diagram.save(str(NAME.with_suffix(".drawio")))
diagram.export(
    str(NAME.with_suffix(".drawio")),
    str(NAME.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
