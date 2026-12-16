"""配图：丢失更新的时间线。两个请求先查再改，都读到 1，都写回 0，额度只少了一次。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import LessonDiagram, export

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "lost-update")

d = LessonDiagram("丢失更新", "额度还剩 1，同一个用户的两个请求几乎同时到达，都先查再改", scheme="macaron")
sq = d.seq(
    [
        ("a", "请求 A", "consumeQuota", "peach"),
        ("db", "PostgreSQL", "quotas 表", "mint"),
        ("b", "请求 B", "consumeQuota", "lav"),
    ],
    x0=60,
    y0=130,
    gap=330,
    head_w=200,
    head_h=64,
)
sq.msg("a", "db", "SELECT remaining → 1")
sq.msg("b", "db", "SELECT remaining → 1")
sq.note("a", "b", "两个请求读到的都是 1：各自判断「还有额度」", kind="soft", pad=40)
sq.msg("a", "db", "UPDATE … SET remaining = 0（1 - 1）")
sq.msg("db", "a", "成功，返回 true", kind="ret")
sq.msg("b", "db", "UPDATE … SET remaining = 0（也是 1 - 1）")
sq.msg("db", "b", "成功，返回 true", kind="ret")
sq.note("a", "b", "两次扣减都成功，额度只少了 1：B 写回的 0 覆盖了 A 写回的 0", kind="bad", pad=40)
bottom = sq.finish()
d.footer(60, bottom + 16, "读图：问题不在某一条语句，而在「读」和「写」之间别人也能读写；修法是把判断和修改合成一步，或者让别人等着。", w=900)
export(d, NAME)
