"""配图：HNSW 从最稀疏的一层往下走，最底层维护候选列表。

运行前将 diagram-kit 的 scripts 目录加到 PYTHONPATH，需有 draw.io 桌面版。
在本文件旁生成同名 .drawio 和 .png。
"""

from math import dist
from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=18, sub_size=17, title_size=28, subtitle_size=19)
name = Path(__file__).resolve().with_suffix("")
d = Diagram("HNSW 怎样找到近邻", "上层点少，一步跨得远；下层点全，走得细", scheme="macaron")

NODES = {
    "a": (80, 60), "b": (180, 26), "c": (150, 92), "d": (270, 66), "e": (330, 20),
    "f": (390, 88), "g": (470, 40), "h": (540, 84), "i": (580, 24),
}  # fmt: skip
LAYERS = (
    ("第 2 层", 110, "ag", ("ag",), "ag"),
    ("第 1 层", 260, "adfgi", ("ad", "df", "dg", "fg", "gi"), "gi"),
    (
        "第 0 层，全部片段都在",
        410,
        "abcdefghi",
        ("ab", "ac", "bd", "cd", "de", "df", "eg", "fg", "fh", "gh", "gi", "hi"),
        "ih",
    ),
)
QUERY = (612, 66)


def center(key: str, top: float) -> tuple[float, float]:
    left, height = NODES[key]
    return 40 + left, top + 34 + height * 0.7


for label, top, *_ in LAYERS:
    d.group(40, top, 640, 126, label, label_size=18)
for _, top, keys, links, path in LAYERS:
    for left, right in links:
        d.line(*center(left, top), *center(right, top), color=d.t.border, width=1.5)
    (x1, y1), (x2, y2) = center(path[0], top), center(path[1], top)
    gap = 13 / dist((x1, y1), (x2, y2))  # 箭头停在圆点外面
    d.line(x1, y1, x2 - (x2 - x1) * gap, y2 - (y2 - y1) * gap, width=3.5, arrow="block")
    for key in keys:
        x, y = center(key, top)
        role = "mint" if top == 410 and key in "ghif" else ("key" if key in path else "lav")
        fill, stroke, _ = d.t.roles[role]
        style = (
            f"ellipse;aspect=fixed;html=1;fillColor={fill};strokeColor={stroke};strokeWidth=1.5;"
        )
        d.vertex("", style, x - 10, y - 10, 20, 20)
    x, y = 40 + QUERY[0], top + 34 + QUERY[1] * 0.7
    fill, stroke, _ = d.t.roles["peach"]
    style = f"rhombus;html=1;fillColor={fill};strokeColor={stroke};strokeWidth=2;"
    d.vertex("", style, x - 11, y - 11, 22, 22)
for upper, lower, key in ((110, 260, "g"), (260, 410, "i")):
    x, y = center(key, upper)
    d.line(x, y + 12, x, center(key, lower)[1] - 12, dashed=True, arrow="block")
d.box(40, 566, 310, 88, "候选列表", "最底层记住 ef_search 个最近的点", role="mint")
d.box(370, 566, 310, 88, "查询向量", "图里的菱形，它本身不在图中", role="peach")

d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
