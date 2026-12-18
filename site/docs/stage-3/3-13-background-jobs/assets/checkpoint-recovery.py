"""逐篇摘要的断点与重新认领。用 PYTHONPATH 指向 diagram-kit 的 scripts 目录。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=22, sub_size=17, edge_size=18, body_size=18)
base = Path(__file__).with_suffix("")
diagram = Diagram("重启后读断点", "租约换令牌，已提交的摘要留在数据库里", scheme="macaron")
sequence = diagram.seq(
    [
        ("first", "消费者甲", "令牌 T1", "peach"),
        ("db", "PostgreSQL", "jobs / job_steps / quotas", "mint"),
        ("second", "消费者乙", "令牌 T2", "lav"),
    ],
    x0=42,
    y0=130,
    gap=303,
    head_w=246,
    head_h=64,
)
sequence.msg("first", "db", "提交 A：摘要和扣费同事务")
sequence.note("first", "db", "甲调用模型处理 B\n尚未提交就被强制结束", kind="bad", width=315)
sequence.note("db", "second", "T1 的租约到期", kind="soft", width=260)
sequence.msg("second", "db", "重新认领，签发 T2")
sequence.msg("db", "second", "A 已提交，下一篇为 B", kind="ret")
sequence.msg("second", "db", "提交 B；依次继续 C")
bottom = sequence.finish()
diagram.footer(42, bottom + 24, "读图：乙从 B 接着做；A 的结果和额度保持不变。", w=760)
diagram.save(str(base) + ".drawio")
diagram.export(str(base) + ".drawio", str(base) + ".png", scale=diagram.scale_for(4000))
