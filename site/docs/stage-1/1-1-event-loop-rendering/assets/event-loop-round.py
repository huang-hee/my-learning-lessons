"""配图：一轮事件循环的三步，以及哪些回调是任务、哪些是微任务。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=20, sub_size=16, edge_label_size=16)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "event-loop-round")

d = Diagram("一轮事件循环", "主线程每一轮都按这个顺序做事", scheme="macaron")

Y, W, H = 150, 250, 130
task = d.box(40, Y, W, H, "① 取一个任务\n执行到底", "执行期间不会被打断", role="lav")
micro = d.box(400, Y, W, H, "② 清空微任务队列", "期间新排进来的微任务\n也在这一步接着执行", role="peach")
render = d.box(760, Y, W, H, "③ 更新渲染", "rAF 回调 → 样式和布局\n→ 绘制", role="mint")

d.edge(task, micro, src="R", dst="L")
d.edge(micro, render, "该画帧时", src="R", dst="L")
d.edge(micro, micro, "新排的微任务", src="TL", dst="TR", points=[(462, Y - 36), (587, Y - 36)])
# 不到画帧的时候，清空微任务后直接进入下一轮；画完一帧也回到第 ① 步
d.edge(micro, task, "不用画帧时，下一轮", src="B", dst="BR", points=[(525, Y + H + 40), (227, Y + H + 40)], dashed=True)
d.edge(render, task, "下一轮", src="B", dst="BL", points=[(885, Y + H + 90), (102, Y + H + 90)])

PY = Y + H + 130
LIST = dict(role="soft", align="left", bold=True, extra="spacingLeft=20;verticalAlign=top;spacingTop=16;")
d.box(40, PY, 470, 170, "任务（也叫宏任务）", "定时器到点的回调\n点击、按键等事件回调\n网络响应的回调\nMessageChannel 收到的消息", **LIST)
d.box(540, PY, 470, 170, "微任务", "Promise 的 then 回调\nawait 之后的代码\nqueueMicrotask 排进来的函数", **dict(LIST, role="note"))
d.text(40, PY + 186, 970, 26, "Node 的事件循环没有第 ③ 步，也没有 requestAnimationFrame。", size=16)
d.text(40, PY + 218, 970, 26, "读图：一个任务结束后，微任务没清空之前，渲染和下一个任务都轮不到。", size=16, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
