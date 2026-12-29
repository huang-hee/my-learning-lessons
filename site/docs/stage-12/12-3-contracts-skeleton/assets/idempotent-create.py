"""配图：一次创建请求怎样判断新建、重发还是冲突。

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
NAME = os.path.join(HERE, "idempotent-create")

d = Diagram("新建、重发还是冲突", "先由唯一键决定谁能写进去，再比较内容", scheme="macaron")

req = d.box(200, 104, 400, 84, "POST /v1/runs", "Idempotency-Key: order-1\n租户和用户来自验过的上下文", role="lav")
ins = d.box(200, 236, 400, 84, "INSERT … ON CONFLICT DO NOTHING", "唯一键：租户 + 用户 + 操作 + 幂等键", role="key")
d.edge(req, ins, src="B", dst="T")

new = d.box(28, 392, 340, 84, "201 新建", "写进去 1 行\n返回新的运行编号", role="ok")
cmp_ = d.box(400, 392, 372, 84, "写进去 0 行：键已经用过", "读出已有记录，比较 request_hash", role="apricot")
d.edge(ins, new, src=(0.1, 1), dst=(0.6235, 0))
d.edge(ins, cmp_, src=(0.9, 1), dst=(0.43, 0))
d.text(256, 344, 120, 24, "changes = 1", size=14)
d.text(576, 344, 184, 24, "changes = 0", size=14)

same = d.box(316, 548, 216, 84, "200 重发", "指纹相同\n返回原来的运行编号", role="mint")
diff = d.box(556, 548, 216, 84, "409 冲突", "指纹不同\nidempotency_conflict", role="bad")
d.edge(cmp_, same, src=(0.1, 1), dst=(0.562, 0))
d.edge(cmp_, diff, src=(0.7, 1), dst=(0.484, 0))

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
