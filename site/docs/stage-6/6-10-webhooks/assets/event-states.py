"""配图：收件表里一个事件的状态迁移。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import SMALL, LessonDiagram, export

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "event-states")

d = LessonDiagram("收件表里一个事件的状态", "inbox 表的 status 列；每个箭头是一个事务，要么整步生效，要么没发生", scheme="macaron")
W, H = 180, 100
pending = d.box(40, 250, W, H, "pending", sub="等着处理", role="lav")
processing = d.box(480, 250, W, H, "processing", sub="带着编号和租约", role="mint")
done = d.box(820, 130, W, H, "done", sub="处理完了", role="soft")
dead = d.box(820, 400, W, H, "dead", sub="死信，等人处理", role="bad")
d.text(40, 140, W, 30, "accept", size=16, bold=True, align="center")
d.line(130, 172, 130, 248, arrow="block")
d.edge(pending, processing, src=(1, 0.2), dst=(0, 0.2))
d.text(220, 192, 260, 48, "claim：到了 run_at，\n次数加 1", size=SMALL, align="center", valign="bottom")
d.edge(processing, pending, src=(0, 0.8), dst=(1, 0.8))
d.text(220, 340, 260, 48, "fail：还有次数，\n隔 10、20、40 秒", size=SMALL, align="center", valign="top")
d.edge(processing, done, "complete", src=(1, 0.25), dst=(0, 0.5), points=[(740, 275), (740, 180)])
d.edge(processing, dead, "次数用完", src=(1, 0.75), dst=(0, 0.5), points=[(740, 325), (740, 450)])
d.edge(dead, pending, "replay：人工放回，次数归零", src="B", dst="B", points=[(910, 545), (130, 545)])
d.panel(
    40,
    580,
    960,
    "租约",
    [
        "processing 超过 60 秒没有结果，claim 会把它再领一次，换一个新编号。",
        "旧编号的 complete 和 fail 都改 0 行，返回 lost。",
    ],
)
export(d, NAME)
