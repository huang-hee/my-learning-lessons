"""用三次列表剖析的实测结果说明累积时间和调用次数。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=17, sub_size=15)
target = Path(__file__).with_suffix("")
d = Diagram("从调用次数找到热点", "每页 100 条会话，同一用户请求三次", scheme="macaron")

d.band(40, 125, 640, 119, "剖析行", None, label_w=95)
card1 = d.box(148, 142, 230, 82, "find_label · 300 次", "自身 1.131 ms\n累计 1.644 ms", role="lav")
card2 = d.box(427, 142, 229, 82, "same_session · 14,175 次", "每次只比较两个 ID", role="mint")
d.edge(card1, card2, src="R", dst="L")

d.band(40, 268, 640, 119, "放大样本", None, label_w=95)
card3 = d.box(148, 286, 230, 82, "每页 50 条", "比较 3,552 次", role="peach")
card4 = d.box(427, 286, 229, 82, "每页 100 条", "比较 14,175 次", role="peach")
d.edge(card3, card4, src="R", dst="L")

d.footer(40, 419, "页大小翻倍，比较次数约变成 4 倍。时间取决于机器。")
d.save(str(target.with_suffix(".drawio")))
d.export(str(target.with_suffix(".drawio")), str(target.with_suffix(".png")), scale=d.scale_for(4000))
