"""画出住宿核对失败时，依赖如何限制可以运行的节点。"""

from pathlib import Path

from drawio_kit import Diagram, TOKENS

TOKENS.update(node_size=22, sub_size=17, edge_label_size=17)

target = Path(__file__).with_suffix("")
diagram = Diagram("失败沿依赖边阻断", "一次住宿核对失败后的画布快照", scheme="macaron")

policy = diagram.box(305, 140, 240, 88, "读取制度", "已完成 · 条款引用", role="ok")
lodging = diagram.box(115, 302, 240, 88, "核对住宿", "失败 · 暂不可用", role="bad")
audience = diagram.box(495, 302, 240, 88, "核对适用范围", "已完成 · 国内出差", role="ok")
draft = diagram.box(305, 464, 240, 88, "拟写通知", "被阻断 · 缺住宿结论", role="apricot")

diagram.edge(policy, lodging, src="L", dst="T", points=[(235, 184)])
diagram.edge(policy, audience, src="R", dst="T", points=[(615, 184)])
diagram.edge(lodging, draft, src="B", dst="L", points=[(235, 508)])
diagram.edge(audience, draft, src="B", dst="R", points=[(615, 508)])

bottom = diagram.panel(
    40, 600, 770, "重试核对住宿",
    ["读取制度和核对适用范围的成功产物继续有效。",
     "住宿核对成功后，拟写通知才能读到两份结论。"],
)
diagram.legend(40, bottom + 25, [("ok", "已完成"), ("bad", "失败"), ("apricot", "被阻断")])
diagram.footer(40, bottom + 64, "读图：箭头从产物提供方指向消费方。")
diagram.save(str(target.with_suffix(".drawio")))
diagram.export(str(target.with_suffix(".drawio")), str(target.with_suffix(".png")), scale=diagram.scale_for(4000))
