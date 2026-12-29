"""配图：第 3 页断开以后，下一次同步怎么接着取。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import LessonDiagram, export

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "resume")

d = LessonDiagram("断开以后从断点接着取", "共 164 行、4 页；查询一直用旧的一批，直到新的一批完成", scheme="macaron")
sq = d.seq(
    [("o", "老系统", "一页 50 行", "ext"), ("s", "同步任务", "sync.ts", "lav"), ("db", "快照", "SQLite", "mint")],
    x0=70, y0=124, gap=350, head_w=190, head_h=60,
)
sq.msg("s", "o", "取第 1 页")
sq.msg("s", "db", "一个事务：存 50 行，下一页 = 2")
sq.msg("s", "o", "取第 2 页")
sq.msg("s", "db", "一个事务：存 50 行，下一页 = 3")
sq.msg("s", "o", "取第 3 页，一直失败")
sq.note("s", "s", "这次同步报错退出", kind="bad", width=260)
sq.note("db", "db", "100 行、下一页 = 3 都留着\n查询仍用旧的一批", kind="note", width=290)
sq.msg("s", "db", "再次运行：断点不到 1 小时，读出下一页 = 3")
sq.msg("s", "o", "取第 3、4 页")
sq.msg("s", "db", "存完，核对行数：164 = 164")
sq.msg("s", "db", "一个事务：标出打架的行，写上完成时间")
sq.note("db", "db", "查询从这一刻起用新的一批", kind="soft", width=290)
bottom = sq.finish()
d.footer(70, bottom + 14, "读图：数据和「下一页」写在同一个事务里，两样要么都在，要么都不在，所以不会漏掉一页。", w=880)
export(d, NAME)
