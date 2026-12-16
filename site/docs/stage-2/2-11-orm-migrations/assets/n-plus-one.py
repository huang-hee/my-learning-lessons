"""配图：同一个会话列表，Drizzle 的三种写法各发出几条 SQL。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import LessonDiagram, export

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "n-plus-one")

d = LessonDiagram("一个用户有 6 个会话：三种写法各发几条 SQL", "每条 SQL 都要等一次 Node 到 PostgreSQL 的往返", scheme="macaron")

COL, GAP, TOP = 300, 30, 110
cols = [20 + i * (COL + GAP) for i in range(3)]
heads = [
    ("循环里查", "for 里 await db.select()", "peach"),
    ("先查会话，再 inArray", "两次 db.select()", "mint"),
    ("关系查询", "db.query.sessions.findMany({ with })", "lav"),
]
sqls = [
    [
        "select … from sessions\nwhere owner_id = $1",
        "select … from messages\nwhere session_id = 'ses_6'",
        "select … from messages\nwhere session_id = 'ses_5'",
        "……每个会话一条……",
        "select … from messages\nwhere session_id = 'ses_1'",
    ],
    [
        "select … from sessions\nwhere owner_id = $1",
        "select … from messages\nwhere session_id in\n('ses_6', …, 'ses_1')",
    ],
    [
        "select … from sessions\nleft join lateral (\n  select json_agg(…)\n  from messages …\n) on true\nwhere owner_id = $1",
    ],
]
totals = ["1 + 6 = 7 条：会话越多越慢（N+1）", "2 条：不随会话个数增加", "1 条：Drizzle 把消息拼成 JSON 数组"]
roles = ["bad", "soft", "soft"]
bottom = 0
for x, (title, sub, role), items, total, tr in zip(cols, heads, sqls, totals, roles):
    d.box(x, TOP, COL, 66, title, sub=sub, role=role)
    y = TOP + 90
    for s in items:
        h = 30 + 22 * s.count("\n")
        d.box(x + 20, y, COL - 40, h, s, role="white", bold=False, size=15, align="left")
        y += h + 12
    bottom = max(bottom, y)
for x, total, tr in zip(cols, totals, roles):
    d.panel(x, bottom + 8, COL, total, [], kind=tr, h=50)
d.footer(20, bottom + 76, "读图：三种写法结果一样；判断是不是 N+1，看 SQL 条数会不会跟着列表长度涨。", w=3 * COL + 2 * GAP)
export(d, NAME)
