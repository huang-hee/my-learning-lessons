"""用 drawio_kit 生成时间线课的审批耗时图。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=22, sub_size=18)
output = Path(__file__).with_suffix("")
diagram = Diagram(
    "从事件计算审批耗时",
    "同一个 call_id 把请求、确认与结果放在一起",
    scheme="macaron",
)

diagram.band(32, 112, 796, 130, "事件时间", "按 seq 解释", label_w=142)
cards = [
    diagram.box(186, 141, 145, 72, "请求工具", "600 ms", role="lav"),
    diagram.box(347, 141, 145, 72, "等待确认", "750 ms", role="peach"),
    diagram.box(508, 141, 145, 72, "收到决定", "2250 ms", role="ok"),
    diagram.box(669, 141, 145, 72, "工具结束", "2600 ms", role="ok"),
]
for left, right in zip(cards, cards[1:], strict=False):
    diagram.edge(left, right, src="R", dst="L")

diagram.band(32, 258, 796, 212, "页面横条", "宽度按时长", label_w=142)


def bar(top: float, start: int, end: int, name: str, role: str) -> None:
    """横条的左边界和宽度都按毫秒换算，500 ms 对应左端。"""
    scale = 628 / 2200
    diagram.box(
        186 + (start - 500) * scale,
        top,
        (end - start) * scale,
        72,
        name,
        f"{start} → {end} ms，共 {end - start} ms",
        role=role,
    )


bar(282, 600, 2600, "工具 save_note", "lav")
bar(374, 750, 2250, "人工确认", "peach")

diagram.legend(32, 492, [("lav", "工具"), ("peach", "确认"), ("ok", "结束事件")])
diagram.footer(32, 531, "读图：等待确认发生在工具耗时之内，统计总耗时时无需再加一遍。")

source = str(output.with_suffix(".drawio"))
diagram.save(source)
diagram.export(source, str(output.with_suffix(".png")), scale=diagram.scale_for(4000))
