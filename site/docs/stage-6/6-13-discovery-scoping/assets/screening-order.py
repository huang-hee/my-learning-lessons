"""配图：候选场景按什么顺序筛，每一关不过去哪里。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=19, sub_size=16, edge_label_size=17)
d = Diagram("先问能不能做，再问值不值得做", "候选场景从上往下过三关，全过了才比较价值", scheme="macaron")

start = d.box(40, 112, 340, 58, "一个候选场景", role="peach", shape="pill")
allow = d.box(40, 212, 340, 112, "有人或制度不允许？", "数据、权限、签字责任", role="apricot", shape="diamond")
count = d.box(40, 366, 340, 112, "三个数都有来源？", "件数、用时、可省比例", role="apricot", shape="diamond")
human = d.box(40, 520, 340, 112, "出错有人能拦下？", "只给建议，由人确认", role="apricot", shape="diamond")
rank = d.box(40, 674, 340, 66, "比价值和难度", "只选一个排进首轮", role="key")

veto = d.box(500, 235, 270, 66, "否决", "写下谁说的、何时重谈", role="bad")
more = d.box(500, 389, 270, 66, "补证据", "写下缺哪个数、找谁要", role="lav")
split = d.box(500, 543, 270, 66, "拆小再评", "先做建议，不做写入", role="lav")

d.edge(start, allow, src="B", dst="T")
d.edge(allow, count, "没有", src="B", dst="T")
d.edge(count, human, "有", src="B", dst="T")
d.edge(human, rank, "有", src="B", dst="T")
d.edge(allow, veto, "有", src="R", dst="L")
d.edge(count, more, "缺", src="R", dst="L")
d.edge(human, split, "没有", src="R", dst="L")

d.footer(40, 768, "读图：右边三个结果都要写负责人和日期。补齐以后，从最上面重新走一遍。", w=740)

name = Path(__file__).with_suffix("")
d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4100))
