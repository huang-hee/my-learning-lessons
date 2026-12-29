"""配图：一轮验证结束，按什么顺序得到四种决定。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=19, sub_size=16, edge_label_size=17)
d = Diagram("四种决定，按顺序往下问", "前一问没有过，就不看后面的数字", scheme="macaron")

rows = d.box(40, 112, 340, 62, "复盘时的全部记录", "口径在收样之前就签了字", role="peach", shape="pill")
critical = d.box(40, 218, 340, 112, "有严重事件？", "开始之后、复盘之前", role="apricot", shape="diamond")
enough = d.box(40, 374, 340, 112, "证据收齐了？", "窗口、件数、每类例外", role="apricot", shape="diamond")
quality = d.box(40, 530, 340, 112, "质量过线？", "可用比例、交接成功", role="apricot", shape="diamond")
pilot = d.box(40, 686, 340, 66, "pilot 申请限定试点", "签字以后才开入口", role="key")

stop = d.box(500, 241, 270, 66, "stop 立刻停", "关入口，恢复人工办法", role="bad")
hold = d.box(500, 397, 270, 66, "hold 继续补", "不改门槛，写明缺什么", role="lav")
iterate = d.box(500, 553, 270, 66, "iterate 修正后重测", "重跑全部，再开新窗口", role="lav")

d.edge(rows, critical, src="B", dst="T")
d.edge(critical, enough, "没有", src="B", dst="T")
d.edge(enough, quality, "齐了", src="B", dst="T")
d.edge(quality, pilot, "过线", src="B", dst="T")
d.edge(critical, stop, "有", src="R", dst="L")
d.edge(enough, hold, "没齐", src="R", dst="L")
d.edge(quality, iterate, "没过", src="R", dst="L")

d.footer(40, 780, "读图：严重事件不用等到复盘。发生的那一刻就走最上面那条向右的箭头。", w=740)

name = Path(__file__).with_suffix("")
d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4100))
