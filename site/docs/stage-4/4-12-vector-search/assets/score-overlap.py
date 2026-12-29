"""配图：有答案和没答案的问题，第一名的相似度混在一起。数字来自 examples/threshold.py。

运行前将 diagram-kit 的 scripts 目录加到 PYTHONPATH，需有 draw.io 桌面版。
在本文件旁生成同名 .drawio 和 .png。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

RIGHT = (0.762, 0.726, 0.719, 0.690, 0.643, 0.641, 0.638, 0.635, 0.632, 0.614) + (
    0.606,
    0.596,
    0.589,
    0.586,
    0.527,
    0.496,
    0.466,
    0.465,
    0.423,
)
WRONG = (0.577, 0.566, 0.490, 0.428)
LEFT, RIGHT_EDGE, LOW, HIGH = 60, 640, 0.40, 0.80

TOKENS.update(node_size=19, sub_size=17, title_size=28, subtitle_size=19)
name = Path(__file__).resolve().with_suffix("")
d = Diagram(
    "第一名的相似度，分不出有没有答案",
    "一个点是一个问题，横轴是第一名的余弦相似度",
    scheme="macaron",
)


def x(score: float) -> float:
    return LEFT + (score - LOW) / (HIGH - LOW) * (RIGHT_EDGE - LEFT)


def dots(scores: tuple[float, ...], y: float, role: str) -> None:
    fill, stroke, _ = d.t.roles[role]
    for index, score in enumerate(scores):
        # 挨得近的点上下错开
        shift = (index % 3 - 1) * 20
        style = (
            f"ellipse;aspect=fixed;html=1;fillColor={fill};strokeColor={stroke};strokeWidth=1.5;"
        )
        d.vertex("", style, x(score) - 8, y + shift - 8, 16, 16)


d.text(40, 110, 620, 28, "库里有答案，第一名也答对了：19 个问题", size=19, bold=True)
dots(RIGHT, 190, "mint")
d.text(40, 250, 620, 28, "库里没有答案：4 个问题", size=19, bold=True)
dots(WRONG, 326, "peach")
d.line(LEFT, 396, RIGHT_EDGE, 396)
for tick in (0.4, 0.5, 0.6, 0.7, 0.8):
    d.line(x(tick), 390, x(tick), 402)
    d.text(x(tick) - 30, 406, 60, 26, f"{tick:.1f}", size=18, align="center")
for limit in (0.5, 0.6):
    d.line(x(limit), 146, x(limit), 244, dashed=True)
    d.line(x(limit), 286, x(limit), 390, dashed=True)
d.box(40, 452, 300, 84, "阈值定在 0.5", "误拒 4 道，放过 2 道", role="soft")
d.box(360, 452, 300, 84, "阈值定在 0.6", "误拒 8 道，放过 0 道", role="soft")

d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
