"""生成双 Agent 的路由和证据交接图。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=17, sub_size=14)
base = Path(__file__).with_suffix("")
diagram = Diagram(
    "调研完成后才交给写作",
    "请求类型决定查哪些来源，证据随请求一起交接",
    scheme="macaron",
)
request = diagram.box(226, 108, 186, 63, "收到请求", "主题与请求类型", role="lav")
route = diagram.box(226, 211, 186, 84, "mode", "请求类型", role="lav", shape="diamond")
diagram.edge(request, route, src="B", dst="T")

brief = diagram.box(44, 360, 158, 65, "调研手册", "handbook", role="mint")
compare = diagram.box(355, 345, 168, 55, "安排对照调研", role="lav")
handbook = diagram.box(264, 454, 158, 65, "调研手册", "handbook", role="mint")
faq = diagram.box(456, 454, 158, 65, "调研问答", "faq", role="mint")
joined = diagram.box(355, 577, 168, 62, "两路都完成", "按手册、问答合并", role="lav")
write = diagram.box(226, 712, 186, 66, "写作 Agent", "收到请求与全部证据", role="key")
verify = diagram.box(226, 836, 186, 67, "检查稿件", "核对原文和来源", role="lav")

diagram.edge(route, brief, "brief", src="L", dst="T", points=[(123, 253)])
diagram.edge(route, compare, "compare", src="R", dst="T", points=[(439, 253)])
diagram.edge(compare, handbook, src="L", dst="T", points=[(343, 373)])
diagram.edge(compare, faq, src="R", dst="T", points=[(535, 373)])
diagram.edge(handbook, joined, src="B", dst="L", points=[(343, 608)])
diagram.edge(faq, joined, src="B", dst="R", points=[(535, 608)])
diagram.edge(brief, write, src="B", dst="L", points=[(123, 745)])
diagram.edge(joined, write, src="B", dst="T", points=[(439, 677), (319, 677)])
diagram.edge(write, verify, src="B", dst="T")
diagram.footer(44, 925, "读图：顺着箭头向下。两条对照分支互不等待。", w=560)

diagram.save(str(base.with_suffix(".drawio")))
diagram.export(
    str(base.with_suffix(".drawio")),
    str(base.with_suffix(".png")),
    scale=diagram.scale_for(4300),
)
