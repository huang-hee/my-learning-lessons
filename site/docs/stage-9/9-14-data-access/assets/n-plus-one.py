"""配图：列出 20 个会话：先查会话再逐个查消息，和一次连接查询的差别。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=14, edge_label_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "n-plus-one")

d = Diagram("N+1 查询：SQL 条数跟着数据变多", "列出 20 个会话，并读出它们的消息", scheme="macaron")
s = d.seq(
    [("app", "你的代码", "遍历会话", "mint"), ("h", "Hibernate", "关联默认懒加载", "lav"), ("db", "PostgreSQL", "每条都是一次往返", "ext")],
    x0=70, y0=112, gap=270, head_w=170, head_h=58,
)
s.msg("app", "h", "查询所有会话")
s.msg("h", "db", "select … from sessions")
s.msg("h", "app", "20 个会话，消息还没有查", kind="ret")
s.frag("loop", "20 次", "app", "db", pad=60)
s.msg("app", "h", "session.getMessages()")
s.msg("h", "db", "select … from messages where session_id = ?")
s.end()
s.note("app", "db", "一共 21 条。会话有 200 个时就是 201 条", kind="note", width=360)
s.msg("app", "h", "查询所有会话 join fetch 消息")
s.msg("h", "db", "select … from sessions left join messages …")
s.msg("h", "app", "20 个会话，消息已经在里面", kind="ret")
s.note("app", "db", "1 条，不管有多少个会话", kind="note", width=360)
y = s.finish()
# 生命线从文字后面穿过，给消息文字垫一层底色
for cell in d.cells:
    if cell.get("style", "").startswith("text;"):
        cell.set("style", cell.get("style") + f"labelBackgroundColor={d.t.bg};")
d.footer(40, y + 16, "读图：循环里的那条 SQL 不在你写的代码里，是 getMessages 触发的，所以要数实际执行的条数。", w=720)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
