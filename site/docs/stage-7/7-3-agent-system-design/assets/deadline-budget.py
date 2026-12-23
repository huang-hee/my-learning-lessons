"""配图：从期限往回减，得到生成最晚停在哪。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = LessonDiagram("2.6 秒怎么分：从期限往回减", "生成最晚停在哪，由它后面的事决定", scheme="macaron")
t = d.t
X, K = 60, 0.36


def bar(y, label, parts, bad):
    d.text(X, y, 900, 28, label, size=17, bold=True)
    at = 0
    for ms, name, role in parts:
        d.box(X + at * K, y + 36, ms * K, 72, name, f"{ms} 毫秒", role=role, size=15,
              align="left" if bad and name == "核对" else "center")
        at += ms
        d.text(X + at * K - 45, y + 114, 90, 22, str(at), size=15, color=t.muted, align="center")
    return y


bar(120, "从期限往回减：最晚第 2600 毫秒回复", [(200, "检索", "mint"), (1800, "生成，最晚停在 2000", "lav"), (400, "核对", "apricot"), (200, "回复", "peach")], False)
bar(300, "先排了 900 毫秒的队：生成只剩 900", [(900, "排队", "white"), (200, "检索", "mint"), (900, "生成，还是停在 2000", "lav"), (400, "核对", "apricot"), (200, "回复", "peach")], False)
bar(480, "凭感觉在 2400 停：最晚第 3000 毫秒才回复", [(200, "检索", "mint"), (2200, "生成，最晚停在 2400", "lav"), (400, "核对", "apricot"), (200, "回复", "peach")], True)
x = X + 2600 * K
d.line(x, 125, x, 156, color=t.stroke("bad"), width=2.5, dashed=True)
d.line(x, 260, x, 336, color=t.stroke("bad"), width=2.5, dashed=True)
d.line(x, 440, x, 625, color=t.stroke("bad"), width=2.5, dashed=True)
d.text(x - 130, 630, 260, 24, "期限 2600 毫秒", size=16, bold=True, align="center", color=t.stroke("bad"))
d.footer(60, 680, "读图：每一段的宽度按时间画。最后一行的生成没有「超时」，整件事却超出了 400 毫秒。")
export(d, NAME)
