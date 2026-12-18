"""配图：read_events → batched → 写库的管道里，一次只有一行在路上；下游要了，上游才往下走一步。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "stream-pipeline")

d = Diagram("一次只有一行在路上", "for batch in batched(read_events(path, on_bad), 1000): save(batch)", scheme="macaron")

Y, H, W, GAP = 130, 110, 190, 110
xs = [40 + i * (W + GAP) for i in range(4)]
cards = [
    ("events.jsonl", "磁盘上 32 MB\n36000 行", "ext"),
    ("read_events", "for line in file：\n读一行、解析、yield", "lav"),
    ("batched", "islice 取 1000 个\n凑满一批再 yield", "mint"),
    ("save(batch)", "调用方的 for 循环\n一次处理一批", "peach"),
]
ids = [d.box(x, Y, W, H, t, s, role=r) for x, (t, s, r) in zip(xs, cards, strict=True)]
labels = ["一块读缓冲", "一个事件", "一批"]
for x, a, b, label in zip(xs[:-1], ids[:-1], ids[1:], labels, strict=True):
    d.edge(a, b, src="R", dst="L")
    # 标签写在箭头上方，不压线
    d.text(x + W, Y + H / 2 - 32, GAP, 24, label, size=14, align="center")

# 下游拉动上游：从右往左的虚线
pull_y = Y + H + 70
d.line(xs[-1] + W / 2, Y + H, xs[-1] + W / 2, pull_y, dashed=True)
d.line(xs[-1] + W / 2, pull_y, xs[0] + W / 2, pull_y, dashed=True)
d.line(xs[0] + W / 2, pull_y, xs[0] + W / 2, Y + H, dashed=True, arrow="block")
d.text(xs[1], pull_y + 8, 2 * W + GAP, 24, "调用方要下一批 → batched 要下一个 → read_events 读下一行", size=15, align="center")

bottom = d.panel(
    40,
    pull_y + 60,
    xs[-1] + W - 40,
    "内存里同时只有一小段",
    [
        "一块读缓冲、正在解析的一行、凑了一半的一批；处理完的行和批都可以被回收，和文件多大无关。",
        "换成 file.read() 或 list(read_events(...))：32 MB 的文件在内存里要占一百多 MB。",
    ],
)
d.legend(40, bottom + 20, [("edge", "数据往下游流"), ("edge-dashed", "下游要了，上游才往下走一步")])
d.footer(40, bottom + 52, "读图：实线是数据的方向，虚线是驱动的方向；每个生成器都停在 yield 上，等下游来要。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
