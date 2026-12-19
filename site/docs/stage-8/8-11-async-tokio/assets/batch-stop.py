"""绘制抓取批次收到停止信号时的清理流程。"""

import os
import sys
from pathlib import Path

if "DIAGRAM_KIT_SCRIPTS" in os.environ:
    sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])

from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(node_size=20, sub_size=16, edge_label_size=16)
name = Path(__file__).with_suffix("")
diagram = Diagram("批次如何停下来", "select! 在任务完成与停止信号之间等待", scheme="macaron")

diagram.band(40, 110, 690, 120, "批次入口", label_w=132)
diagram.band(40, 250, 690, 240, "竞争结果", label_w=132)

waiting = diagram.box(
    320, 130, 240, 80, "等待 select!", "轮询两条分支", role="key"
)
report = diagram.box(
    190, 270, 220, 75, "收到一份结果", "join_next() 完成", role="lav"
)
cancel = diagram.box(
    480, 270, 220, 75, "收到停止信号", "send(()) 或发送端关闭", role="lav"
)
continue_batch = diagram.box(
    190, 395, 220, 75, "记录这份结果", "还有任务就继续等", role="mint"
)
cleanup = diagram.box(
    480, 395, 220, 75, "等待任务清理", "shutdown().await", role="mint"
)

diagram.edge(waiting, report, src=(0.25, 1), dst="T", points=[(380, 237), (300, 237)])
diagram.edge(waiting, cancel, src=(0.75, 1), dst="T", points=[(500, 237), (590, 237)])
diagram.edge(report, continue_batch, src="B", dst="T")
diagram.edge(cancel, cleanup, src="B", dst="T")

diagram.legend(40, 510, [("key", "等待两个事件"), ("lav", "就绪事件"), ("mint", "后续动作")])
diagram.footer(40, 552, "读图：右支等任务退出后，批次才返回 Cancelled。", w=650)
diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
