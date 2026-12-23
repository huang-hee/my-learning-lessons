"""配图：报告文件的三种扩展名，以及列表怎样对待它们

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
NAME = os.path.join(HERE, "report-files")

d = Diagram("扩展名就是文件的状态", "列表只把 .json 当成报告", scheme="macaron")

W, H = 200, 84
tmp = d.box(40, 110, W, H, ".tmp", "正在写，或写到一半断电", role="note")
done = d.box(320, 110, W, H, ".json", "内容完整的报告", role="mint")
bad = d.box(600, 110, W, H, ".damaged", "内容读不出来", role="peach")
d.edge(tmp, done, "改名", src="R", dst="L")
d.edge(done, bad, "改名", src="R", dst="L")

skip = d.box(40, 270, W, H, "忽略", "用户没有收到成功的回执", role="lav")
show = d.box(320, 270, W, H, "列出来", "缺少的字段用默认值补上", role="lav")
count = d.box(600, 270, W, H, "只计数", "文件留着，方便找回", role="lav")
for a, b in ((tmp, skip), (done, show), (bad, count)):
    d.edge(a, b, "list", src="B", dst="T")
d.text(40, 376, 740, 24, "读图：两次改名都在同一个目录里完成，别的程序只会看到改名前或改名后。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
