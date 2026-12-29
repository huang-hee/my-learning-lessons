"""配图：每份数据归谁写，谁手里只有副本。箭头从归属方指向副本。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=14, edge_label_size=14, band_size=16, panel_size=15, subtitle_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "data-ownership")

d = Diagram("每份数据归谁写", "实线框是归属方，虚线框是副本；箭头从归属方指向副本", scheme="macaron")

LX, LW = 28, 214
BX, BW = 318, 226
RX, RW = 612, 160


def owner(x, y, w, h, title, facts, role):
    return d.box(x, y, w, h, title, facts, role=role)


# 左：三个归属方
agent = owner(LX, 118, LW, 92, "Agent Core", "run_status、run_event\ntool_call", "peach")
task = owner(LX, 236, LW, 92, "任务执行器", "task_snapshot、execution\nattempt、lease", "peach")
ent = owner(LX, 354, LW, 92, "企业连接器", "receipt、connector\ndelivery", "peach")

# 中：BFF，上面三块是副本，下面是自己的
d.group(BX - 14, 104, BW + 28, 502, "")
d.text(BX, 580, BW, 22, "BFF", size=16, bold=True, align="center")
copies = [("run_status、run_event", "运行的副本", 124), ("task_snapshot", "任务的副本", 242), ("receipt", "回执的副本", 360)]
reps = [d.box(BX, y, BW, 80, name, sub, role="ext", dashed=True) for name, sub, y in copies]
own = owner(BX, 472, BW, 96, "BFF 自己的数据", "workspace、session、note\nrun_request、audit\nrealtime_ticket", "apricot")
for a, b in zip((agent, task, ent), reps):
    d.edge(a, b, src="R", dst="L")

# 右：桌面端
desk_copy = d.box(RX, 484, RW, 72, "note", "桌面端的副本", role="ext", dashed=True)
d.edge(own, desk_copy, src="R", dst="L")
desk = owner(RX, 380, RW, 80, "桌面端", "pending_note\n离线时没交上的", "lav")

# 右上：没有副本的
owner(RX, 124, RW, 92, "知识服务", "document\nchunk、answer", "mint")
owner(RX, 242, RW, 80, "策略边车", "rate_window", "mint")

d.legend(LX, 632, [("peach", "归属方"), ("pending", "副本：只照着归属方同步")])

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
