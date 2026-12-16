"""配图：会话表和消息表的结构、约束，以及两张表怎么关联。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import LessonDiagram, export

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "tables")

d = LessonDiagram(
    "会话和消息：两张表，一条外键",
    "一个会话有多条消息；每条消息的 session_id 必须指向一个存在的会话",
    scheme="macaron",
)

sessions = d.table(
    20, 120, 400, "sessions", [
        ("id  text collate \"C\"  主键", "pk"),
        "owner_id  text  非空",
        "title  text  非空，检查：去掉首尾空白后 1～60 字",
        ("", "sep"),
        ("created_at  timestamptz  非空", "muted"),
        ("updated_at  timestamptz  非空", "muted"),
    ], role="key", sub="会话",
)
messages = d.table(
    560, 120, 420, "messages", [
        ("id  text collate \"C\"  主键", "pk"),
        ("session_id  text  非空，外键 → sessions.id", "fk"),
        "role  text  检查：user 或 assistant",
        "content  text  非空",
        ("", "sep"),
        ("created_at  timestamptz  非空", "muted"),
    ], role="mint", sub="消息",
)
d.edge(sessions, messages, "1 对多\n删除会话时\n消息一起删除", src="R", dst="L", arrow="ERzeroToMany", start_arrow="ERmandOne")

y = d.panel(20, 380, 960, "约束各管什么", [
    "主键：每行一个不重复、不为空的编号，按它找到唯一的一行。",
    "非空、检查：这一列不能缺、取值要满足条件；违反时报 23502、23514。",
    "外键：引用的那一行必须存在；违反时报 23503。on delete cascade：被引用的行删掉时，引用它的行一起删。",
])
d.footer(20, y + 20, "读图：斜体是外键，灰色是时间列；线两端的符号表示一个会话对应零到多条消息。", w=960)
export(d, NAME)
