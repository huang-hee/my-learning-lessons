"""配图：两个副本同时迁移，先拿咨询锁再读版本。用 PYTHONPATH 指向 diagram-kit 的 scripts 目录。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=22, sub_size=17, edge_size=18, body_size=18)
base = Path(__file__).with_suffix("")
diagram = Diagram("两个副本同时迁移", "先拿到咨询锁，再读停在哪个版本", scheme="macaron")
sequence = diagram.seq(
    [
        ("first", "副本甲", "alembic upgrade head", "peach"),
        ("db", "PostgreSQL", "alembic_version 表", "mint"),
        ("second", "副本乙", "alembic upgrade head", "lav"),
    ],
    x0=42,
    y0=130,
    gap=256,
    head_w=236,
    head_h=64,
)
sequence.msg("first", "db", "pg_advisory_xact_lock：拿到")
sequence.msg("second", "db", "pg_advisory_xact_lock：排队")
sequence.msg("first", "db", "读版本：停在 0001")
sequence.msg("first", "db", "执行 0002，版本改成 0002")
sequence.msg("first", "db", "提交，咨询锁自动释放")
sequence.msg("db", "second", "轮到乙，拿到锁", kind="ret")
sequence.msg("second", "db", "读版本：已经是 0002")
sequence.note("db", "second", "没有要执行的迁移，正常退出", kind="soft", width=290)
bottom = sequence.finish()
diagram.footer(42, bottom + 24, "读图：不排队时，两边都读到 0001，都去加同一列，后到的报「列已存在」。", w=720)
diagram.save(str(base) + ".drawio")
diagram.export(str(base) + ".drawio", str(base) + ".png", scale=diagram.scale_for(4000))
