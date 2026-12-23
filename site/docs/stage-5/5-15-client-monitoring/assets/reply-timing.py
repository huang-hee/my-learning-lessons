"""一次流式回答的四个数在时间轴上各指哪一段。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=17, sub_size=14, band_size=15, edge_label_size=14)
output = Path(__file__).with_suffix("")
d = Diagram("一次回答里的四个数", "横轴是从点「发送」开始的秒数，每个小块是一段文字", scheme="macaron")

LEFT, SCALE = 60, 92
def at(second):
    return LEFT + second * SCALE

y = 190
d.box(at(0), y, 7.3 * SCALE, 40, "", role="soft")
for second in (0.3,):
    d.box(at(second) - 5, y, 10, 40, "", role="pending", dashed=True)
for second in (3.2, 3.7, 6.3, 7.2):
    d.box(at(second) - 5, y, 10, 40, "", role="lav")
d.text(at(0.3) - 50, y + 44, 120, 22, "空片段，不算", size=14, align="center")
def span(start, end, row, label, role):
    d.box(at(start), row, (end - start) * SCALE, 34, label, role=role, size=15)
span(0, 3.2, 130, "首字 3.2 秒", "peach")
span(3.7, 6.3, 130, "停顿 2.6 秒，记 1 次", "bad")
span(3.2, 7.2, 268, "有字的 4 秒，15 个字，每秒 4 个", "mint")
span(0, 7.3, 314, "总用时 7.3 秒，正常结束", "note")
for tick in range(8):
    d.text(at(tick) - 20, 356, 40, 20, str(tick), size=14, align="center")
d.footer(LEFT, 388, "读图：首字之前等得再久也只算在首字里，不算停顿。")

source = str(output.with_suffix(".drawio"))
d.save(source)
d.export(source, str(output.with_suffix(".png")), scale=d.scale_for(4000))
