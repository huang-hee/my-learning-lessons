"""用 drawio_kit 生成「从最近的检查点续算」的示意图。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=19, sub_size=16, edge_label_size=17)
output = Path(__file__).with_suffix("")
d = Diagram("拖到第 170 条，只应用 20 条事件", "每 50 条存一份投影结果", scheme="macaron")

left, width = 70, 780
at = lambda count: left + width * count / 200  # noqa: E731
top = 196
for count in (0, 50, 100, 150, 200):
    d.box(at(count) - 42, top - 66, 84, 60, "检查点" if count else "空状态", str(count), role="ok" if count != 150 else "key", size=16)
for start, end, role in ((0, 150, "soft"), (150, 170, "peach"), (170, 200, "ext")):
    d.box(at(start), top + 14, at(end) - at(start), 48, "", role=role)
d.text(at(0), top + 26, at(150) - at(0), 24, "第 1～150 条：结果已经存好，不再应用", size=18, align="center")

d.box(at(170) - 13, top + 128, 150, 62, "游标", "第 170 条", role="key")
d.line(at(170), top + 122, at(170), top + 68, arrow="block")
d.box(160, top + 128, 470, 62, "从 150 的检查点出发，应用 151～170", "检查点是不可变的，用完还在", role="peach")
d.line(630, top + 159, at(160), top + 68, arrow="block", points=[(at(160), top + 159)])

d.legend(40, top + 222, [("soft", "已经算过"), ("peach", "这次要应用"), ("ext", "还没发生")])
d.footer(40, top + 256, "读图：最多应用 49 条就能到任何位置，和录制有多长无关。")
source = str(output.with_suffix(".drawio"))
d.save(source)
d.export(source, str(output.with_suffix(".png")), scale=d.scale_for(4000))
