"""配图：四层限额一层套一层，以及全局排满时的保底名额。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(subtitle_size=15, node_size=17, sub_size=14, edge_label_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "limits")

d = Diagram("四层限额一层套一层", "数的都是未完成任务：排队、运行和等待重试", scheme="macaron")

ramp = d.t.ramp
d.group(40, 115, 760, 345, "全部租户　最多 64", fill=d.t.soft, label_size=17)
d.group(60, 155, 440, 285, "甲公司（租户）　最多 24", fill=ramp[0], label_size=17)
d.group(80, 195, 260, 225, "小王（用户）　最多 12", fill=d.t.bg, label_size=17)
d.box(100, 240, 220, 48, "工作区「差旅」 最多 8", role="lav", size=16)
d.box(100, 298, 220, 48, "工作区「采购」 最多 8", role="lav", size=16)
d.box(100, 356, 220, 48, "再建几个也只有 12", role="bad", size=16)
d.group(355, 195, 130, 225, "小李　最多 12", fill=d.t.bg, label_size=16)
d.box(368, 240, 104, 164, "小王排满了\n小李照样\n能提交", role="mint", size=15)
d.group(520, 155, 260, 285, "乙公司（租户）　最多 24", fill=ramp[0], label_size=17)
d.box(540, 240, 220, 164, "保底 2 个", "64 个全占满时\n每个租户仍能有\n2 个未完成任务", role="apricot")

d.text(40, 478, 760, 24, "读图：从最里层往外查，哪一层满了就在哪一层拒绝，并写明是哪一层。", size=15, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
