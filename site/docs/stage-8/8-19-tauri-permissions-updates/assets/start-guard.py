"""配图：新版本启动时的观察和退回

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
NAME = os.path.join(HERE, "start-guard")

d = Diagram("新版本要自己证明能用（macOS）", "update.json 里的启动次数，决定下一次怎么办", scheme="macaron")

W, H = 220, 76
a = d.box(40, 110, W, H, "装好 1.2.0", "次数 0", role="lav")
b = d.box(300, 110, W, H, "第一次启动", "次数 1", role="lav")
c = d.box(560, 110, W, H, "第二次启动", "次数 2", role="lav")
ok = d.box(300, 270, W, H, "页面确认可用", "清掉记录，之后不再数", role="mint")
back = d.box(560, 270, W, H, "第三次启动", "换回 1.1.0，不开窗口", role="peach")
skip = d.box(560, 430, W, H, "1.1.0 继续工作", "1.2.0 不再提示", role="mint")
d.edge(a, b, src="R", dst="L")
d.edge(b, c, src="R", dst="L")
d.edge(b, ok, "确认", src="B", dst="T")
d.edge(c, back, "没有确认", src="B", dst="T")
d.edge(c, ok, points=[(590, 228), (480, 228)], src=(0.14, 1), dst=(0.82, 0))
d.edge(back, skip, src="B", dst="T")
d.text(40, 270, 220, 76, "页面脚本跑到最后一行\n才调用 confirm_started", size=14, color=d.t.muted)
d.text(40, 530, 740, 24, "读图：崩溃、白屏、卡死都走同一条路。其他平台没有留下旧版，第三次启动换不回去。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
