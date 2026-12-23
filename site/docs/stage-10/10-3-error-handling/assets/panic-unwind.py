"""配图：panic 往外退的路线：沿途执行 defer，被 recover 接住；另一个 goroutine 里的 panic 接不到。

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
NAME = os.path.join(HERE, "panic-unwind")

d = Diagram("panic 只在自己的 goroutine 里往外退", "每退一层，先执行那一层的 defer", scheme="macaron")

W, H = 300, 66
LX, RX = 60, 420

d.group(40, 110, 340, 400, "goroutine 1", label_size=16)
main = d.box(LX, 150, W, H, "main", "拿到 err，继续执行", role="mint")
run = d.box(LX, 280, W, H, "RunTool", "defer 里有 recover", role="key", sub_color=d.t.bg)
tool = d.box(LX, 410, W, H, "tool()", "found[0] 越界，panic", role="bad")
d.edge(tool, run, "往外退", src="T", dst="B")
d.edge(run, main, "返回 ErrPanic", src="T", dst="B")

d.group(400, 110, 340, 400, "goroutine 2：用 go 启动的", label_size=16)
dead = d.box(RX, 150, W, H, "整个进程退出", "退出码 2", role="bad")
top = d.box(RX, 280, W, H, "已经是最外层", "没有人能接", role="pending")
task = d.box(RX, 410, W, H, "go func() { … }()", "里面 panic", role="bad")
d.edge(task, top, "往外退", src="T", dst="B")
d.edge(top, dead, src="T", dst="B")

d.text(40, 526, 700, 24, "读图：两边的调用栈互不相通，右边的 panic 不会经过左边的 RunTool。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
