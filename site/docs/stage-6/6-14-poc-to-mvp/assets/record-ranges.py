"""配图：同一条时间线上，进分母的范围和算严重事件的范围不一样长。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=19, sub_size=16, edge_label_size=16)
d = Diagram("分母看窗口，严重事件看到复盘", "两把尺子的起点一样，终点不一样", scheme="macaron")

START, END, REVIEW = 60, 480, 740
Y = 210
for x, title, sub in (
    (START, "7 月 20 日 09:00", "开始（含）"),
    (END, "7 月 24 日 18:00", "结束（不含）"),
    (REVIEW, "7 月 27 日 10:00", "复盘"),
):
    left = {START: START - 20, END: END - 85, REVIEW: REVIEW - 130}[x]
    align = {START: "left", END: "center", REVIEW: "right"}[x]
    d.text(left, Y - 86, 170, 28, title, size=18, bold=True, align=align)
    d.text(left, Y - 58, 170, 24, sub, size=16, align=align)
    d.line(x, Y - 26, x, 470, dashed=True)
d.line(START - 20, Y, REVIEW + 40, Y, arrow="block", width=2)

d.box(START, 236, END - START, 74, "进统计的范围", "目标团队、目标主题、首次收到的请求", role="lav")
d.box(START, 336, REVIEW - START, 74, "算严重事件的范围", "所有记录：重发、别的主题、收窗以后的都算", role="bad")

d.badge(166, 432, "1")
d.text(200, 430, 240, 30, "X03 重发时泄露", size=17)
d.badge(520, 432, "2")
d.text(554, 430, 180, 30, "X06 收窗后泄露", size=17)

d.footer(40, 496, "读图：X03 和 X06 都不进分母，都要触发「立刻停」。", w=740)

name = Path(__file__).with_suffix("")
d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4100))
