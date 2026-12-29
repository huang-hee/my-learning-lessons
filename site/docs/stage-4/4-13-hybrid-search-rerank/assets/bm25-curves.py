"""配图：BM25 的词频因子和长度因子。公式同 examples/bm25_curve.py 的 gain。

运行前将 diagram-kit 的 scripts 目录加到 PYTHONPATH，需有 draw.io 桌面版。
在本文件旁生成同名 .drawio 和 .png。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

WIDTH, HEIGHT = 560, 220

TOKENS.update(node_size=20, sub_size=18, title_size=28, subtitle_size=19)
name = Path(__file__).resolve().with_suffix("")
d = Diagram("词频和长度怎样影响得分", "纵轴是一个词贡献的倍数，还要再乘 idf", scheme="macaron")
COLORS = [d.t.roles["peach"][2], d.t.primary, d.t.roles["mint"][2]]
GRID = "#DDE3EA"


def gain(times: float, length: float, k1: float, b: float) -> float:
    return times * (k1 + 1) / (times + k1 * (1 - b + b * length))


def chart(top: int, title: str, high: float, ticks: list[tuple[float, str]], xs, curves) -> None:
    left, bottom = 90, top + 40 + HEIGHT
    d.text(40, top, 640, 28, title, size=20, bold=True)
    for value in range(int(high) + 1):
        y = bottom - value / high * HEIGHT
        d.line(left, y, left + WIDTH, y, color=GRID, width=1)
        d.text(left - 40, y - 13, 28, 26, str(value), size=18, align="right")
    for place, text in ticks:
        d.text(left + place * WIDTH - 40, bottom + 8, 80, 26, text, size=18, align="center")
    for (label, curve), color in zip(curves, COLORS, strict=True):
        points = [(left + place * WIDTH, bottom - curve(x) / high * HEIGHT) for place, x in xs]
        d.line(*points[0], *points[-1], points=points[1:-1], color=color, width=3)
        d.text(left + WIDTH + 10, points[-1][1] - 14, 110, 28, label, size=18)


steps = [index / 40 for index in range(41)]
chart(
    110,
    "同一个词出现的次数（长度正好是平均值）",
    3,
    [(times / 10, f"{times} 次") for times in (0, 2, 4, 6, 8, 10)],
    [(place, place * 10) for place in steps],
    [(f"k1 = {k1}", lambda x, k1=k1: gain(x, 1, k1, 0.75)) for k1 in (0.5, 1.2, 2.0)],
)
chart(
    450,
    "文档的长度（词只出现 1 次，k1 = 1.2）",
    2,
    [(length / 4, f"{length} 倍") for length in (0, 1, 2, 3, 4)],
    [(place, place * 4) for place in steps],
    [(f"b = {b}", lambda x, b=b: gain(1, x, 1.2, b)) for b in (0, 0.3, 0.75)],
)

d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
