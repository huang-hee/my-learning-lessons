"""配图：学一节课的流程，以及每一步是在课文页上做还是在终端和编辑器里做。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=13, edge_label_size=13, band_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "lesson-loop")

d = Diagram("学一节课的流程", "哪一步在课文页上做，哪一步在终端和编辑器里做", scheme="macaron")

W, H = 210, 66
COL = [180, 420, 660, 900]  # 四列卡片的左边
d.band(40, 120, 1140, 130, "课文页", "浏览器")
d.band(40, 270, 1140, 300, "终端和编辑器", "仓库根目录")

read = d.box(COL[0], 152, W, H, "读课文", "原理和动手写的每一步", role="lav")
done = d.box(COL[2], 152, W, H, "标记完成", "进度存在当前浏览器", role="ok")
quiz = d.box(COL[3], 152, 240, H, "做自测题", "看解释，弄清错在哪", role="lav")

start = d.box(COL[0], 320, W, H, "pnpm lesson start", "起始代码复制到 workspace", role="mint")
edit = d.box(COL[1], 320, W, H, "改代码", "workspace/<编号> 里", role="key")
test = d.box(COL[2], 320, W, H, "pnpm lesson test", "逐条判题", role="mint")
judge = d.box(COL[3] + 50, 310, 140, 86, "全部满足？", role="apricot", shape="diamond")
demo = d.box(COL[3], 470, 240, H, "pnpm lesson demo --mine", "看自己代码的效果", role="mint")
reset = d.box(COL[1], 470, W, H, "pnpm lesson reset", "备份后恢复起始代码", role="ext", dashed=True)

d.edge(read, start, src="B", dst="T")
d.edge(start, edit, src="R", dst="L")
d.edge(edit, test, src="R", dst="L")
d.edge(test, judge, src="R", dst="L")
d.edge(judge, edit, "否：看没满足的原因", src="T", dst="T", points=[(1020, 290), (525, 290)])
d.edge(judge, demo, "是", src="B", dst="T")
d.edge(demo, quiz, src="R", dst="R", points=[(1170, 503), (1170, 185)])
d.edge(quiz, done, src="L", dst="R")
d.edge(reset, edit, "想从头再来", src="T", dst="B", dashed=True)

d.legend(
    40,
    600,
    [
        ("lav", "在课文页上"),
        ("mint", "课程命令"),
        ("key", "你写代码的地方"),
        ("ext", "需要时才用"),
    ],
)
d.footer(40, 632, "读图：上面一行在浏览器里做，下面在终端和编辑器里做；判题没全过就回到改代码，直到全部满足。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
