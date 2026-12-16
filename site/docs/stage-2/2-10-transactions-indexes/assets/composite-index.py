"""配图：复合索引 (session_id, created_at, id) 怎么定位一个会话、为什么省掉排序；只有 (session_id) 时为什么还要排序。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import LessonDiagram, export

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "composite-index")

d = LessonDiagram(
    "复合索引怎么定位",
    "查询：WHERE session_id = 'ses_long' ORDER BY created_at DESC, id DESC LIMIT 50",
    scheme="macaron",
)

ROW_H, W, TOP = 38, 400, 160


def column(x, title, rows):
    d.text(x, TOP - 48, W, 36, title, size=17, bold=True, align="center")
    ids = []
    for i, (text, role) in enumerate(rows):
        ids.append(d.box(x, TOP + i * (ROW_H + 6), W, ROW_H, text, role=role, bold=False, size=15))
    return ids


left = column(20, "(session_id, created_at, id)", [
    ("ses_a　　 1 月 3 日 09:00　msg_17", "white"),
    ("ses_a　　 1 月 5 日 10:30　msg_88", "white"),
    ("ses_long　3 月 1 日 08:00　msg_long_1", "mint"),
    ("ses_long　3 月 1 日 08:01　msg_long_2", "mint"),
    ("……（ses_long 的 5000 条，按时间排好）", "mint"),
    ("ses_long　3 月 2 日 23:59　msg_long_5000", "key"),
    ("ses_m　　 1 月 2 日 07:15　msg_42", "white"),
    ("ses_m　　 1 月 4 日 18:20　msg_301", "white"),
])
right = column(520, "只有 (session_id)", [
    ("ses_a", "white"),
    ("ses_a", "white"),
    ("ses_long → 3 月 2 日 10:12 的那条", "peach"),
    ("ses_long → 3 月 1 日 08:00 的那条", "peach"),
    ("……（按行在表里的位置排）", "peach"),
    ("ses_long → 3 月 1 日 17:40 的那条", "peach"),
    ("ses_m", "white"),
    ("ses_m", "white"),
])
y_end = TOP + 8 * (ROW_H + 6)
d.text(20, y_end + 8, W, 84,
       "① 树按第一列定位，直接跳到 ses_long 这一段\n② 这一段已经按 (created_at, id) 排好\n③ 从末尾往前读 50 条就是答案，不用排序",
       size=15, valign="top")
d.text(520, y_end + 8, W, 84,
       "① 同样能跳到 ses_long 这一段\n② 段内按行在表里的位置排，不一定是时间顺序\n③ 要把 5000 条都取出来，排序后留 50 条",
       size=15, valign="top")
d.footer(20, y_end + 100,
         "读图：索引按列的顺序排序，第一列相同再比第二列。只有等值条件的列在前、排序的列紧跟在后，才能省掉排序。", w=900)
export(d, NAME)
