"""配图：「每个会话带上最后一条消息」的三种写法：逐个查、窗口函数、LATERAL。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import LessonDiagram, export

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "latest-per-group")

d = LessonDiagram(
    "每组取最新一条：三种写法",
    "100 个会话，各取最后一条消息；三种写法结果相同，往返次数和数据库做的事不同",
    scheme="macaron",
)

COL_W, GAP, TOP, H = 310, 25, 120, 440
cols = [20 + i * (COL_W + GAP) for i in range(3)]

# ---- 逐个查 ----
x = cols[0]
d.group(x, TOP, COL_W, H, "① 逐个查（N+1）", fill=d.t.soft, label_size=16)
app = d.box(x + 30, TOP + 55, COL_W - 60, 56, "Node 服务", role="lav")
db = d.box(x + 30, TOP + 255, COL_W - 60, 56, "PostgreSQL", role="mint")
d.edge(app, db, src=(0.15, 1), dst=(0.15, 0))
d.edge(app, db, src=(0.85, 1), dst=(0.85, 0), key=True)
d.text(x + 70, TOP + 118, COL_W - 140, 134, "左边 1 次：\n查出 100 个会话\n\n右边 100 次：\n每个会话查一次\n最后一条", size=15, align="center")
d.text(x + 15, TOP + 335, COL_W - 30, 120, "发出 101 条 SQL\n每条都要一次网络往返\n会话越多越慢", size=15, valign="top")

# ---- 窗口函数 ----
x = cols[1]
d.group(x, TOP, COL_W, H, "② 窗口函数 row_number()", fill=d.t.soft, label_size=16)
d.text(x + 15, TOP + 45, COL_W - 30, 50, "按会话分组，组内按时间从新到旧编号", size=15, valign="top")
rows = [("ses_a 的消息 9:30", "1", "key"), ("ses_a 的消息 9:10", "2", "lav"), ("ses_a 的消息 9:00", "3", "lav"),
        ("ses_b 的消息 8:40", "1", "key"), ("ses_b 的消息 8:20", "2", "lav")]
for i, (label, rn, role) in enumerate(rows):
    y = TOP + 100 + i * 46
    d.box(x + 25, y, COL_W - 110, 38, label, role=role, bold=False)
    d.box(x + COL_W - 75, y, 50, 38, f"rn={rn}", role=role, bold=False)
d.text(x + 15, TOP + 345, COL_W - 30, 110, "只留 rn = 1 的行，1 条 SQL\n每条消息都要参与编号，\n消息很多时计算量大", size=15, valign="top")

# ---- LATERAL ----
x = cols[2]
d.group(x, TOP, COL_W, H, "③ LEFT JOIN LATERAL", fill=d.t.soft, label_size=16)
sess = d.box(x + 30, TOP + 55, COL_W - 60, 56, "sessions 的每一行", "ses_a、ses_b ……", role="lav")
sub = d.box(x + 30, TOP + 215, COL_W - 60, 96, "子查询", "WHERE session_id = s.id\nORDER BY created_at DESC\nLIMIT 1", role="peach")
d.edge(sess, sub, "每一行执行一次，\n能引用 s.id", src="B", dst="T")
d.text(x + 15, TOP + 335, COL_W - 30, 120, "1 条 SQL\n没有消息的会话也保留（LEFT）\n有合适的索引时每次只读一行\n（2.10 讲索引）", size=15, valign="top")

d.footer(20, TOP + H + 20, "读图：② ③ 都在数据库里一次算完；③ 的子查询像对每个会话调用一次函数。", w=3 * COL_W + 2 * GAP)
export(d, NAME)
