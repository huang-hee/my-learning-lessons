"""配图：一次更新经过的触发、渲染、提交三步，以及每一步里决定渲染次数的规则。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=13, edge_label_size=13)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "render-phases")

d = Diagram("一次更新的三步", "触发、渲染、提交，各自做什么，跳过发生在哪里", scheme="macaron")

COLS = [(40, "① 触发"), (370, "② 渲染"), (700, "③ 提交")]
W, TOP, H = 300, 120, 370
for x, label in COLS:
    d.group(x, TOP, W, H, label, label_size=16)

CARD_W, CARD_H = W - 40, 78


def card(col, row, title, sub, role="lav"):
    x = COLS[col][0] + 20
    y = TOP + 48 + row * (CARD_H + 22)
    return d.box(x, y, CARD_W, CARD_H, title, sub, role=role)


t1 = card(0, 0, "调用 set 函数", "更新先放进队列，不立刻渲染", role="key")
t2 = card(0, 1, "攒成一批", "刷新之前攒下的更新合成一次渲染；\n点击在微任务里刷新，其他在下一个宏任务")
t3 = card(0, 2, "新值和旧值相同", "Object.is 相等时可以跳过；\n有时要先调用一次组件才能确认", role="mint")

r1 = card(1, 0, "调用组件函数", "得到新的元素树；StrictMode 下\n开发时每次调用两遍", role="key")
r2 = card(1, 1, "子组件跟着调用", "父组件渲染，里面写的子组件也渲染；\n从外面传进来的 children 不会")
r3 = card(1, 2, "和上一次的树对比", "同一位置、同一类型、同一 key：复用，\nstate 留下；否则卸载旧的、挂载新的")

c1 = card(2, 0, "改 DOM", "只改对比出来有差别的地方", role="key")
c2 = card(2, 1, "执行 effect", "先清理上一次的，再执行这一次的")
c3 = card(2, 2, "effect 里又 set", "又一次触发：多出一轮渲染", role="bad")

for a, b in ((t1, t2), (r1, r2), (r2, r3), (c1, c2), (c2, c3)):
    d.edge(a, b, src="B", dst="T")
d.edge(t2, r1, src="R", dst="L", points=[(355, 268), (355, 207)])
d.edge(r3, c1, src="R", dst="L", points=[(685, 468), (685, 207)])
LOOP_Y = TOP + H + 30
d.edge(c3, t1, "effect 里的更新回到触发", src="B", dst="L", dashed=True, points=[(850, LOOP_Y), (22, LOOP_Y), (22, 207)])

bottom = d.panel(
    40,
    LOOP_Y + 40,
    960,
    "渲染次数由什么决定",
    [
        "触发：一批更新只渲染一次；值没变可以省掉一次，但不保证一定省掉",
        "渲染：父组件渲染时，它这次返回的子元素都要再调用一遍；元素对象没变的，React 直接跳过",
        "提交：effect 里再 set，就要再走一遍三步",
    ],
)
d.legend(40, bottom + 24, [("key", "每一步的主要工作"), ("mint", "可以跳过"), ("bad", "多出来的一轮"), ("edge", "先后")])
d.footer(40, bottom + 56, "读图：从左到右是一次更新经过的三步；虚线表示 effect 里的更新会让整个过程再来一遍。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
