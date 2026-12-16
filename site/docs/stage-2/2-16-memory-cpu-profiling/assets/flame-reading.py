"""配图：火焰图怎么读——横向是时间，纵向是调用关系；自身耗时是一格里没被下一层盖住的部分。

数字取自本课截图里的那次录制（截断 2000 条历史）。依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。
运行前把环境变量 DIAGRAM_KIT_SCRIPTS 设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import SMALL, LessonDiagram, export

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "flame-reading")

d = LessonDiagram(
    "火焰图怎么读",
    "截断 2000 条历史的一次请求：上一层调用下一层；越宽越久",
    scheme="macaron",
)

X0, WIDTH, ROW, Y0 = 150, 820, 40, 140
d.box(X0, Y0, WIDTH, ROW - 4, "路由处理函数（anonymous）", role="white", size=SMALL, bold=False, align="left", extra="spacingLeft=10;")
d.box(X0, Y0 + ROW, WIDTH, ROW - 4, "fitToContext　总耗时约 1120 毫秒", role="lav", size=SMALL, bold=False, align="left", extra="spacingLeft=10;")
# 第三层：一千多次 countTokens，中间的空隙是 fitToContext 自己在 map、join、slice
x = X0
for i in range(26):
    w = 26
    d.box(x, Y0 + 2 * ROW, w, ROW - 4, "", role="peach")
    x += w + 5.5
d.text(X0, Y0 + 3 * ROW + 2, WIDTH, 26, "countTokens × 1800 多次：每次只有零点几毫秒，加起来约 970 毫秒", size=SMALL, color=d.t.font("peach"))

# 两个方向的说明
d.line(X0, Y0 - 24, X0 + WIDTH, Y0 - 24, arrow="block", width=2)
d.text(X0 + WIDTH - 260, Y0 - 52, 260, 24, "横向：时间。越宽，花的时间越多", size=SMALL, align="right")
d.line(X0 - 28, Y0, X0 - 28, Y0 + 3 * ROW, arrow="block", width=2)
d.text(X0 - 140, Y0 + ROW - 6, 100, 60, "纵向：\n谁调用谁", size=SMALL, align="right")

d.panel(
    X0,
    Y0 + 3 * ROW + 50,
    WIDTH,
    "自身耗时（Self time）和总耗时（Total time）",
    [
        "总耗时：这一格从头到尾的宽度，包括它调用的函数。fitToContext 约 1120 毫秒，几乎就是整个请求。",
        "自身耗时：这一格里没被下一层盖住的部分。countTokens 约 970 毫秒，fitToContext 只有约 130 毫秒。",
        "Bottom-up 按自身耗时排序，第一行 countTokens 是「花时间的地方」；它被调用了上千次，要改的是调用它的 fitToContext。",
    ],
)
export(d, NAME)
