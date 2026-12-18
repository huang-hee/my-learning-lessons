"""差旅报销的现状泳道图。用 diagram-kit 和 draw.io CLI 导出。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=21, sub_size=16, edge_label_size=16)
diagram = Diagram(
    "住宿报销现在怎样流转", "沿一笔报销看查制度、处理例外和人工确认的交接", scheme="macaron"
)

for title, top in (
    ("申请人", 116),
    ("报销专员", 255),
    ("财务规则负责人", 394),
    ("审批负责人", 533),
):
    diagram.band(32, top, 800, 125, title)

submit = diagram.box(240, 156, 196, 62, "H1 提交报销", "金额 · 城市 · 入住日", role="peach")
verify = diagram.box(240, 295, 196, 62, "H2 查适用制度", "查看住宿日生效版本", role="key")
exception = diagram.box(458, 434, 182, 62, "H3 核对例外", "检查书面批准", role="lav")
decide = diagram.box(650, 573, 150, 62, "H4 确认结果", "人工通过或退回", role="key")
notify = diagram.box(650, 156, 150, 62, "收到结果", "结束本次核对", role="peach")

diagram.edge(submit, verify, src="B", dst="T")
diagram.edge(verify, submit, src="LT", dst="LB", dashed=True, points=[(204, 310), (204, 202)])
diagram.edge(verify, exception, src="BR", dst="L", points=[(387, 465)])
diagram.edge(verify, decide, src="B", dst="L", points=[(338, 604)])
diagram.edge(exception, submit, src=(0.11, 0), dst="R", dashed=True, points=[(478, 187)])
diagram.edge(exception, decide, src="R", dst="T", points=[(725, 465)])
diagram.edge(decide, notify, src="R", dst="R", points=[(820, 604), (820, 187)])

for x, y, width, label in (
    (158, 235, 105, "缺字段补问"),
    (488, 232, 135, "缺件挂起、补件"),
    (399, 399, 85, "例外申请"),
    (435, 575, 96, "标准口径"),
    (653, 437, 96, "有批准证据"),
    (724, 373, 96, "通知申请人"),
):
    diagram.text(x, y, width, 23, label, size=16)

diagram.legend(32, 686, [("peach", "申请人操作"), ("key", "人工核对"), ("edge-dashed", "材料补问")])
diagram.footer(32, 724, "先沿 H1 → H2 → H4 走一遍，再回看 H3 缺件怎样回到申请人。", w=800)

name = Path(__file__).with_suffix("")
diagram.save(str(name.with_suffix(".drawio")))
diagram.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=diagram.scale_for(4100))
