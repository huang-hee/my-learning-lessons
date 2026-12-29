"""配图：案例 A 里，一句原话怎样一路变成验收标准。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=19, sub_size=16, edge_label_size=16)
d = Diagram("从一句原话到一条验收标准", "每一行都能往上找到依据，往下找到去处", scheme="macaron")

rows = [("材料", 112), ("证据表", 236), ("场景评估表", 360), ("范围说明", 484), ("验收标准", 608)]
for name, top in rows:
    d.band(32, top, 760, 108, name)

W = 268
LEFT, RIGHT = 188, 496
talk = d.box(LEFT, 135, W, 62, "访谈二、登记表、掐表", "原话，40 条，每条 6 分钟", role="peach")
power = d.box(RIGHT, 135, W, 62, "审批负责人的访谈", "原话，权限矩阵 M6", role="peach")
i2 = d.box(LEFT, 259, W, 62, "I2 按入住日查版本", "亲历", role="lav")
i4 = d.box(RIGHT, 259, W, 62, "I4 试点账号没有写权限", "亲历", role="lav")
s1 = d.box(LEFT, 383, W, 62, "S1 住宿标准核对", "首轮", role="key")
s3 = d.box(RIGHT, 383, W, 62, "S3 自动审批", "否决", role="bad")
p1 = d.box(LEFT, 507, W, 62, "做什么 P1", "给出上限和原文出处", role="lav")
no = d.box(RIGHT, 507, W, 62, "不做什么", "批准或退回报销单", role="lav")
a1 = d.box(LEFT, 631, W, 62, "A1 20 条里至少过 18 条", "报销主管签字，7 月 27 日", role="key")

for a, b in ((talk, i2), (i2, s1), (s1, p1), (p1, a1), (power, i4), (i4, s3), (s3, no)):
    d.edge(a, b, src="B", dst="T")

d.footer(32, 738, "读图：左边是做的，右边是不做的。不做的也要有依据，也要写进范围说明。", w=760)

name = Path(__file__).with_suffix("")
d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4100))
