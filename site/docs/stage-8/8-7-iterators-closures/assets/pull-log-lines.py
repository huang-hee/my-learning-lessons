"""从日志源按需读取，取满两条目标告警后停止。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=23, sub_size=19)
base = Path(__file__).with_suffix("")
diagram = Diagram(
    "前两条目标告警需要读几行？",
    "先筛选制度和级别，再限制匹配数量",
    scheme="macaron",
)
diagram.band(45, 122, 790, 118, "创建管道", "还没取值", label_w=170)
diagram.box(235, 144, 580, 73, "读取 0 行", "管道只保存输入和匹配规则", role="lav")

group_y = 269
diagram.band(45, group_y, 790, 294, "取两个金额", "逐行向上游取值", label_w=170)
first = diagram.box(235, group_y + 20, 580, 70, "第 1～4 行 → 680 元",
                    "前三行级别、版本或知识库不匹配", role="ok")
second = diagram.box(235, group_y + 111, 580, 70, "第 5～6 行 → 720 元",
                     "第 5 行金额无效，继续读取", role="ok")
stop = diagram.box(235, group_y + 202, 580, 70, "第 7 行留在上游",
                   "take(2) 已满足，不继续读取", role="bad")
diagram.edge(first, second, src="B", dst="T")
diagram.edge(second, stop, src="B", dst="T")

diagram.legend(45, 583, [("ok", "产出金额"), ("bad", "后续输入未读取")])
diagram.footer(45, 627, "累计 2 条，1400 元。读取了 6 行。", w=790)
diagram.save(str(base.with_suffix(".drawio")))
diagram.export(
    str(base.with_suffix(".drawio")),
    str(base.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
