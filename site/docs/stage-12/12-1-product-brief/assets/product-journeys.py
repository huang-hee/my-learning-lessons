"""配图：三条业务旅程，各自由谁触发、交付什么、入口应答停在哪个状态。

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
NAME = os.path.join(HERE, "product-journeys")

d = Diagram("三条旅程各交付什么", "从左往右：谁触发，系统交付什么，入口应答里的状态", scheme="macaron")

rows = [
    ("知识问答", ("知识运营人员", "导入制度，发起问答"), ("带 sourceId 的回答", "没有依据就拒答"), ("completed", "应答就是结果", "ok")),
    ("受控执行", ("业务执行人员", "提交会改数据的计划"), ("批准后才建工单", "批准前工单数是 0"), ("waiting_approval", "等审批人决定", "apricot")),
    ("企业事件", ("企业系统", "推送工单变更"), ("写审计，通知工作台", "失败留下重试记录"), ("completed", "收下事件给回执", "ok")),
]
X = (40, 292, 544)
W = 216
for x, title, role in zip(X, ("谁触发", "系统交付什么", "入口应答的状态"), ("lav", "peach", "mint")):
    d.box(x, 108, W, 40, title, role=role, size=16)
for i, (name, trigger, result, state) in enumerate(rows):
    y = 172 + i * 124
    d.group(28, y - 6, 744, 112)
    d.text(44, y, 300, 26, name, size=16, bold=True)
    start = d.box(X[0], y + 30, W, 66, *trigger, role="lav")
    mid = d.box(X[1], y + 30, W, 66, *result, role="peach")
    end = d.box(X[2], y + 30, W, 66, state[0], state[1], role=state[2])
    d.edge(start, mid, src="R", dst="L")
    d.edge(mid, end, src="R", dst="L")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
