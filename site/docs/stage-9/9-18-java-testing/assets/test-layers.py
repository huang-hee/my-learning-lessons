"""配图：审批服务的三层测试：各自真的运行了什么、用时多少。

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
NAME = os.path.join(HERE, "test-layers")

d = Diagram("审批服务的三层测试", "越往下越快、写得越多；越往上越真、写得越少", scheme="macaron")
L = 40
rows = [
    (110, 220, "ApprovalFlowTest", "3 条，约 2.7 秒", "lav",
     "真的：整个应用、HTTP、PostgreSQL\n替身：RunResumer\n只有它能发现：SQL 写错、各层接错、\n几个请求同时来"),
    (252, 330, "ApprovalControllerTest", "8 条，约 1.2 秒", "apricot",
     "真的：Spring MVC、JSON、校验\n替身：ApprovalService\n能发现：状态码不对、漏了校验、\n参数没传下去"),
    (394, 440, "ApprovalServiceTest", "8 条，约 0.3 秒", "mint",
     "真的：ApprovalService 一个类\n替身：仓储用假的，时钟自己拨\n能发现：期限、归属、重复提交、\n被抢先，每种情况一条"),
]
for y, w, name, sub, role, note in rows:
    d.box(L + (440 - w) / 2, y, w, 100, name, sub, role=role, shape="rect")
    d.text(510, y + 4, 330, 100, note, size=14)
d.text(40, 524, 800, 26, "读图：一条规则放在能发现它的最低一层去测，上面那层只确认接得通，不再把每种情况重测一遍。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
