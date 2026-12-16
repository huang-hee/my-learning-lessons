"""配图：memo 包过的组件，这一次渲染能不能跳过（与 examples/memo-cases.mjs 的四幕一致）。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=18, sub_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "memo-check")

d = Diagram("memo 组件这次能不能跳过渲染", "父组件重新渲染时，下面三件事都没变才跳过", scheme="macaron")

MAIN_X, MAIN_W = 60, 300
OUT_X, OUT_W = 430, 210
NOTE_X, NOTE_W = 680, 270

start = d.box(MAIN_X, 110, MAIN_W, 64, "父组件重新渲染", "子组件用 memo 包过", role="peach", shape="pill")
q1 = d.box(MAIN_X, 220, MAIN_W, 100, "每个 prop 都相等？", "逐个用 Object.is 比较", role="apricot", shape="diamond")
q2 = d.box(MAIN_X, 370, MAIN_W, 100, "读的 Context 没变？", "value 用 Object.is 比较", role="apricot", shape="diamond")
q3 = d.box(MAIN_X, 520, MAIN_W, 100, "自己的 state 没变？", "没有排队的更新", role="apricot", shape="diamond")
skip = d.box(MAIN_X, 670, MAIN_W, 64, "跳过", "不调用组件函数，子树也不渲染", role="ok")

r1 = d.box(OUT_X, 238, OUT_W, 64, "渲染", "memo 白包了", role="bad")
r2 = d.box(OUT_X, 388, OUT_W, 64, "渲染", "memo 拦不住", role="bad")
r3 = d.box(OUT_X, 538, OUT_W, 64, "渲染", "本来就该渲染", role="lav")

d.edge(start, q1, src="B", dst="T")
d.edge(q1, q2, "是", src="B", dst="T")
d.edge(q2, q3, "是", src="B", dst="T")
d.edge(q3, skip, "是", src="B", dst="T", key=True)
d.edge(q1, r1, "否", src="R", dst="L")
d.edge(q2, r2, "否", src="R", dst="L")
d.edge(q3, r3, "否", src="R", dst="L")

d.sticky(NOTE_X, 222, NOTE_W, 96, "每次渲染都新建的对象、函数、\nJSX 元素（包括 children）\n都不相等", role="note", size=15)
d.sticky(NOTE_X, 372, NOTE_W, 96, "Provider 的 value\n每次渲染都是新对象", role="note", size=15)
d.sticky(NOTE_X, 522, NOTE_W, 96, "组件自己调用了 set 函数，\n传入的值和旧值不同", role="note", size=15)

d.legend(MAIN_X, 770, [("ok", "跳过渲染"), ("bad", "多余的渲染"), ("note", "常见原因")])
d.footer(MAIN_X, 804, "读图：三个判断都是「是」才跳过；右侧便签是走到「否」的常见原因。", w=NOTE_X + NOTE_W - MAIN_X)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
