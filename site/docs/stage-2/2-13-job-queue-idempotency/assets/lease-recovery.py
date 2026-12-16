"""配图：消费者崩溃后怎么恢复。A 领到任务、续租、被杀；租约到期后 B 重新领走；A 拿旧令牌完成不生效。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import LessonDiagram, export

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "lease-recovery")

d = LessonDiagram("消费者崩溃后，任务怎么回到队列", "租约 30 秒；消费者每 10 秒续一次", scheme="macaron")
sq = d.seq(
    [
        ("a", "消费者 A", "", "peach"),
        ("db", "PostgreSQL", "jobs 表", "mint"),
        ("b", "消费者 B", "", "lav"),
    ],
    x0=60,
    y0=130,
    gap=340,
    head_w=200,
    head_h=60,
)
sq.msg("a", "db", "第 0 秒 claim → 令牌 t1，租约到第 30 秒")
sq.msg("a", "db", "第 10 秒 extend(t1) → 租约到第 40 秒")
sq.note("a", "a", "第 15 秒 A 被杀：没完成，也没报告失败", kind="bad", width=300)
sq.msg("b", "db", "第 20 秒 claim → 领不到（租约没到期）")
sq.msg("b", "db", "第 40 秒 claim：先把租约到期的放回队列，\n再领 → 令牌 t2，第 2 次")
sq.note("a", "b", "假如 A 只是卡住了、没死：它带着 t1 来 complete，令牌对不上，改 0 行，不会覆盖 B 的结果", kind="soft", pad=40)
bottom = sq.finish()
d.footer(60, bottom + 16, "读图：任务至少被处理一次，也可能不止一次（A 可能做了一半），所以处理函数要幂等。", w=900)
export(d, NAME)
