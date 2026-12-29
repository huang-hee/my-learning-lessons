"""配图：一轮执行的状态，以及每个状态占不占名额。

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
NAME = os.path.join(HERE, "states")

d = Diagram("一轮执行的状态，只有 running 占着名额", "失败、超时和 panic 走同一条路", scheme="macaron")

queued = d.box(40, 150, 190, 76, "排队", "不占名额", role="peach")
running = d.box(330, 150, 190, 76, "running", "占 1 个名额", role="key", sub_color=d.t.bg)
ok = d.box(620, 150, 180, 76, "succeeded", "成功", role="mint")
retry = d.box(330, 330, 190, 76, "retry_wait", "退避，不占名额", role="apricot")
dead = d.box(620, 330, 180, 76, "dead_letter", "等人处理", role="bad")
gone = d.box(40, 330, 190, 76, "cancelled", "父 context 取消", role="note")

d.edge(queued, running, "拿到名额", src="R", dst="L")
d.edge(running, ok, src="R", dst="L")
d.edge(running, retry, "失败，还能再试", src="B", dst="T")
d.edge(running, dead, "次数用完\n或不可重试", src="R", dst="T", points=[(570, 188), (570, 270), (710, 270)])
d.edge(retry, queued, "等待结束", src="L", dst="B", label_offset=0.31, points=[(280, 368), (280, 270), (135, 270)])
# 三条虚线：排队、running、retry_wait 都能取消
d.edge(queued, gone, src=(0.21, 1), dst=(0.21, 0), dashed=True)
d.edge(running, gone, src=(0.1, 1), dst=(0.75, 0), dashed=True, points=[(349, 302), (182, 302)])
d.edge(retry, gone, src=(0, 0.8), dst=(1, 0.8), dashed=True)
new = d.box(620, 470, 180, 76, "新的 execution", "attempt 从 1 开始", role="lav")
d.edge(dead, new, "人工重试", src="B", dst="T")

d.text(40, 470, 560, 78, "虚线：父 context 取消时，排队、running、retry_wait 都变成 cancelled。\n回调返回之前一直是 running，超时也不例外。\n退避结束后不直接执行，要重新排队拿名额。", size=15, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
