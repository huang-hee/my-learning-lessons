"""展示缓存的键如何决定数据归属。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=17, sub_size=15)
target = Path(__file__).with_suffix("")
d = Diagram("缓存键决定谁会命中", "Alice 的精选门槛为 1 条消息，Bob 为 4 条", scheme="macaron")

d.band(40, 125, 640, 119, "共享键", None, label_w=95)
card1 = d.box(146, 145, 221, 78, "Alice 首先读取", "policy → 1", role="lav")
card2 = d.box(427, 145, 230, 78, "Bob 读到 1", "拿到了 Alice 的规则", role="bad")
d.edge(card1, card2, src="R", dst="L")

d.band(40, 268, 640, 119, "按用户\n分键", None, label_w=95)
card3 = d.box(146, 288, 221, 78, "Alice 首先读取", "alice → 1", role="lav")
card4 = d.box(427, 288, 230, 78, "Bob 读取自己的规则", "bob → 4", role="mint")
d.edge(card3, card4, src="R", dst="L")

d.footer(40, 419, "同一用户共享规则。不同用户占用不同的缓存条目。")
d.save(str(target.with_suffix(".drawio")))
d.export(str(target.with_suffix(".drawio")), str(target.with_suffix(".png")), scale=d.scale_for(4000))
