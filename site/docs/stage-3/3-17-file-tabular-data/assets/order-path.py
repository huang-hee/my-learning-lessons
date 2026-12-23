"""配图：一条订单记录从输入到接收或拒收。

用 diagram-kit 的 drawio_kit 生成同名 .drawio 与 .png。
PYTHONPATH 指向 diagram-kit 的 scripts 目录。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=18, sub_size=15, subtitle_size=15)
d = Diagram("一条原始订单去哪里", "先读出记录和位置，再校验字段与编号", scheme="macaron")
d.band(40, 108, 610, 101, "读取", label_w=70)
d.band(40, 468, 610, 107, "导出", label_w=70)

inputs = [
    d.box(122, 128, 155, 60, "CSV", "编码、引号、空行", role="ext"),
    d.box(299, 128, 155, 60, "Excel", "值、格式、公式", role="ext"),
    d.box(476, 128, 155, 60, "PDF", "约定的文字模板", role="ext"),
]
raw = d.box(228, 249, 297, 60, "原始记录 RawRow", "带文件名和来源位置", role="lav")
check = d.box(216, 345, 321, 88, "字段合法且编号新？", None, shape="diamond", role="peach")
good = d.box(130, 495, 208, 61, "干净 CSV", "写规范值与安全文本", role="mint")
bad = d.box(416, 495, 208, 61, "拒收清单", "位置、列名、原值、原因", role="bad")

d.edge(inputs[0], raw, src="B", dst="T", points=[(200, 223), (295, 223)], extra="entryX=0.225;")
d.edge(inputs[1], raw, src="B", dst="T")
d.edge(inputs[2], raw, src="B", dst="T", points=[(554, 223), (459, 223)], extra="entryX=0.775;")
d.edge(raw, check, src="B", dst="T")
d.edge(check, good, "是", src="L", dst="T", points=[(190, 389), (190, 448), (234, 448)])
d.edge(check, bad, "否", src="R", dst="T", points=[(562, 389), (562, 448), (520, 448)])

bottom = d.panel(40, 595, 610, "对账", ["被接收的条数 + 被拒收的条数 = 已读出的记录数", "编码分不清、表头不符、超过上限时整份退回，不算记录"])
d.legend(40, bottom + 16, [("ext", "来源"), ("mint", "接收"), ("bad", "待确认")])
d.footer(40, bottom + 53, "读图：每条记录只沿一个出口写出。")

path = Path(__file__)
d.save(str(path.with_suffix(".drawio")))
d.export(str(path.with_suffix(".drawio")), str(path.with_suffix(".png")), scale=d.scale_for(4000))
