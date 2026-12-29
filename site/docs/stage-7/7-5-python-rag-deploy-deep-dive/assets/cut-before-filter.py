"""配图：先取前三名再过滤，和先过滤再取前三名。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = LessonDiagram("lin 能读的那一条，丢在哪一步", "lin 只能读 travel。问题是「北京住宿标准」", scheme="macaron")
t = d.t
RANKED = ["finance/hotel-audit@4", "finance/hotel-budget@2", "finance/hotel-contract@1", "finance/hotel-exception@3", "travel/expense-policy@2"]


def column(x, title, items, cut, result, bad):
    d.group(x, 116, 420, 560, title)
    y = 172
    for number, name in enumerate(items):
        mine = name.startswith("travel")
        d.box(x + 30, y, 360, 48, f"{number + 1}　{name}", role="mint" if mine else "white", size=16)
        y += 60
        if number + 1 == cut:
            d.line(x + 14, y - 4, x + 406, y - 4, color=t.stroke("bad"), width=2.5, dashed=True)
            d.text(x + 30, y, 360, 24, "只取前三名，线以下的丢掉", size=15, color=t.stroke("bad"), align="center")
            y += 32
    d.box(x + 30, 582, 360, 68, result[0], result[1], role="bad" if bad else "ok", size=17)


column(40, "先取前三名，再去掉读不到的", RANKED, 3, ("剩 0 条", "回答：没有找到你能查看的依据"), True)
column(500, "先去掉读不到的，再取前三名", RANKED[4:], 0, ("剩 1 条，expense-policy@2", "回答带着它作出处"), False)
d.footer(40, 700, "读图：绿色是 lin 读得到的条款，白色是财务库的。右边的排名里一开始就没有财务库。")
export(d, NAME)
