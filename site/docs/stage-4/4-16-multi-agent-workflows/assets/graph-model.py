"""配图：调研写作的流程写成图，brief 这次运行走到了哪里。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。把 diagram-kit 的 scripts
目录加入 PYTHONPATH 后运行，在本目录生成同名 .drawio 和 .png。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=25, subtitle_size=16, node_size=19, sub_size=15, edge_label_size=15)

stem = Path(__file__).resolve().with_suffix("")
d = Diagram(
    "report.json 的 7 个节点，和 mode 为 brief 的一次运行",
    "卡片里是节点编号和它的状态，线上写的是输出端口。虚线没有数据",
    scheme="macaron",
)

ask = d.box(290, 110, 240, 66, "ask", "completed，运行的输入", role="lav")
route = d.box(560, 250, 240, 66, "route", "completed", role="apricot")
handbook = d.box(40, 390, 240, 66, "handbook", "completed", role="mint")
faq = d.box(560, 390, 240, 66, "faq", "skipped", role="pending")
write = d.box(290, 540, 240, 66, "write", "completed", role="mint")
review = d.box(290, 680, 240, 66, "review", "waiting_approval", role="key")
publish = d.box(290, 820, 240, 66, "publish", "pending", role="white")

d.edge(ask, handbook, "request", src="L", dst="T", points=[(160, 143)], label_offset=-0.65)
d.edge(ask, route, "request", src="R", dst="T", points=[(680, 143)], label_offset=-0.4)
d.edge(ask, write, "request", src="B", dst="T")
d.edge(route, faq, "case:compare", src="B", dst="T", dashed=True)
d.edge(handbook, write, "evidence", src="B", dst="L", points=[(160, 573)], label_offset=0.3)
d.edge(faq, write, "evidence", src="B", dst="R", points=[(680, 573)], dashed=True, label_offset=0.3)
d.edge(write, review, "draft", src="B", dst="T")
d.edge(review, publish, "approved", src="B", dst="T", dashed=True)

d.save(str(stem.with_suffix(".drawio")))
d.export(
    str(stem.with_suffix(".drawio")), str(stem.with_suffix(".png")), scale=d.scale_for(4000)
)
