"""演练从项目证据开始，经条件变更检验方案，最后按同一标准重答。"""

import os

from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(node_size=20, sub_size=16, edge_label_size=16)

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "interview-cycle")
d = Diagram("一次 50 分钟的模拟面试", "先给出证据，再用新条件检验决策", scheme="macaron")
opening = d.box(128, 128, 430, 72, "自述与深挖 · 10 分钟", "拿一条可复现的项目证据", role="lav")
design = d.box(128, 230, 430, 72, "原始设计 · 15 分钟", "写下状态归属或试点门槛", role="key")
followup = d.box(128, 332, 430, 72, "两轮追问 · 10 分钟", "指出哪条假设失效，重做决策", role="apricot")
close = d.box(128, 434, 430, 72, "反问和复盘 · 15 分钟", "记下答案原话、证据和重答标准", role="mint")

for source, target in [(opening, design), (design, followup), (followup, close)]:
    d.edge(source, target, src="B", dst="T")

d.edge(close, design, "换题后重答", src="R", dst="R", points=[(688, 470), (688, 266)])
d.footer(65, 555, "搭档在进入追问时才揭示新条件。")
d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
