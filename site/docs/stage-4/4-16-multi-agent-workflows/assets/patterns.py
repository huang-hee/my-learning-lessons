"""配图：六种编排模式各自的形状。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。把 diagram-kit 的 scripts
目录加入 PYTHONPATH 后运行，在本目录生成同名 .drawio 和 .png。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=25, subtitle_size=16, node_size=17, sub_size=15, edge_label_size=15)

stem = Path(__file__).resolve().with_suffix("")
d = Diagram(
    "六种编排模式的形状",
    "前三种由程序安排好，后三种做几次、交给谁，由模型的输出决定",
    scheme="macaron",
)

W, H, GAP = 340, 260, 20
CELLS = [(40 + (W + GAP) * (n % 2), 110 + (H + GAP) * (n // 2)) for n in range(6)]
TITLES = ["顺序", "路由", "并行", "编排者与执行者", "评审循环", "交接控制权"]
for (x, y), title in zip(CELLS, TITLES, strict=True):
    d.group(x, y, W, H, title, label_size=19)

x, y = CELLS[0]
a = d.box(x + 110, y + 50, 120, 46, "调研", role="mint")
b = d.box(x + 110, y + 122, 120, 46, "写作", role="mint")
c = d.box(x + 110, y + 194, 120, 46, "核对", role="lav")
d.edge(a, b, src="B", dst="T")
d.edge(b, c, src="B", dst="T")

x, y = CELLS[1]
a = d.box(x + 95, y + 56, 150, 74, "类型", role="apricot", shape="diamond")
b = d.box(x + 24, y + 182, 130, 50, "速览流程", role="mint")
c = d.box(x + 186, y + 182, 130, 50, "对照流程", role="mint")
d.edge(a, b, src="L", dst="T", points=[(x + 89, y + 93)])
d.edge(a, c, src="R", dst="T", points=[(x + 251, y + 93)])

x, y = CELLS[2]
a = d.box(x + 105, y + 46, 130, 46, "主题", role="lav")
b = d.box(x + 24, y + 122, 130, 46, "查手册", role="mint")
c = d.box(x + 186, y + 122, 130, 46, "查问答", role="mint")
e = d.box(x + 105, y + 198, 130, 46, "合并", role="lav")
d.edge(a, b, src="L", dst="T", points=[(x + 89, y + 69)])
d.edge(a, c, src="R", dst="T", points=[(x + 251, y + 69)])
d.edge(b, e, src="B", dst="L", points=[(x + 89, y + 221)])
d.edge(c, e, src="B", dst="R", points=[(x + 251, y + 221)])

x, y = CELLS[3]
a = d.box(x + 95, y + 50, 150, 56, "编排者", role="key")
workers = [d.box(x + 20 + 104 * n, y + 180, 92, 50, "执行者", role="mint") for n in range(3)]
d.edge(a, workers[0], src="L", dst="T", points=[(x + 66, y + 78)])
d.edge(a, workers[1], "派几件由它定", src="B", dst="T")
d.edge(a, workers[2], src="R", dst="T", points=[(x + 274, y + 78)])

x, y = CELLS[4]
a = d.box(x + 24, y + 70, 110, 54, "写作", role="mint")
b = d.box(x + 206, y + 70, 110, 54, "评审", role="key")
c = d.box(x + 196, y + 190, 130, 50, "采用", role="lav")
d.edge(a, b, "稿件", src=(1, 0.25), dst=(0, 0.25))
d.edge(b, a, "意见", src=(0, 0.8), dst=(1, 0.8))
d.edge(b, c, "合格或该停了", src="B", dst="T")

x, y = CELLS[5]
a = d.box(x + 16, y + 70, 100, 54, "前台", role="key")
b = d.box(x + 224, y + 70, 100, 54, "报销专员", role="mint")
c = d.box(x + 120, y + 190, 100, 50, "用户", role="lav")
d.edge(a, b, "整段对话", src="R", dst="L")
d.edge(b, c, "直接答复", src="B", dst="R", points=[(x + 274, y + 215)], label_offset=-0.4)
d.edge(c, a, "提问", src="L", dst="B", points=[(x + 66, y + 215)], label_offset=0.4)

d.save(str(stem.with_suffix(".drawio")))
d.export(
    str(stem.with_suffix(".drawio")), str(stem.with_suffix(".png")), scale=d.scale_for(4000)
)
