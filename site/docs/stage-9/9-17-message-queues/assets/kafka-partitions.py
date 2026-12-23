"""配图：Kafka 的分区、位点、消费组，以及成员退出后的重平衡。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=14, edge_label_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "kafka-partitions")

d = Diagram("Kafka：分区归谁，读到第几条", "一个主题四个分区，一个消费组三个成员", scheme="macaron")
offs = [(6, 4), (5, 5), (7, 3), (4, 2)]
for i, (n, done) in enumerate(offs):
    y = 130 + i * 78
    d.text(40, y, 70, 40, f"分区 {i}", size=15, bold=True)
    for k in range(n):
        d.box(112 + k * 46, y, 42, 40, str(k), role="white" if k < done else "apricot", bold=False)
    d.text(112, y + 42, 330, 22, f"位点 {done}：下一条读 {done} 号" if done < n else f"位点 {done}：没有积压", size=14, color=d.t.muted)
c1 = d.box(610, 150, 200, 58, "成员一", "分区 0、分区 1", role="lav")
c2 = d.box(610, 278, 200, 58, "成员二", "分区 2", role="lav")
c3 = d.box(610, 356, 200, 58, "成员三", "分区 3，退出了", role="bad", dashed=True)
d.line(450, 150, 560, 150); d.line(450, 228, 560, 228); d.line(560, 150, 560, 228); d.line(560, 180, 610, 180, arrow="block")
d.line(450, 306, 610, 306, arrow="block")
d.line(450, 384, 610, 384, arrow="block", dashed=True)
d.panel(40, 452, 770, "成员三退出以后，重平衡", ["分区 3 改分给别的成员，比如成员二。它从提交过的位点 2 接着读：成员三做完了、还没来得及提交的，会再做一遍。", "成员多于分区时，多出来的成员分不到分区，闲着。"])
d.text(40, 566, 780, 26, "读图：白色是提交过的，黄色是还没提交的。一个分区同时只归一个成员，所以分区里的顺序保得住。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
