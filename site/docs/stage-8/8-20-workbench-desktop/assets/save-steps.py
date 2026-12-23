"""配图：点下批准以后，一份报告经过的检查，以及每一步失败时返回的错误码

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
NAME = os.path.join(HERE, "save-steps")

d = Diagram("一次保存要过四关", "任何一关没过，磁盘上都不会多出报告", scheme="macaron")

X, W, H, GAP = 40, 310, 72, 104
steps = [
    ("核对内容", "标题 100 字、正文 2000 字以内", "lav"),
    ("占住 Saving", "同时只处理一份", "lav"),
    ("系统确认框", "显示的就是将要保存的内容", "lav"),
    ("写 .tmp，再改名成 .json", "写完整了才出现在列表里", "lav"),
    ("发系统通知", "报告已经在磁盘上", "mint"),
]
ids = [d.box(X, 100 + i * GAP, W, H, t, n, role=r) for i, (t, n, r) in enumerate(steps)]
for a, b in zip(ids, ids[1:]):
    d.edge(a, b, src="B", dst="T")

FX, FW = 470, 300
outs = [
    ("invalid_report", "页面提示改内容", "peach"),
    ("busy", "上一份还没有处理完", "peach"),
    ("declined", "草稿还在，可以改了再来", "peach"),
    ("storage", "删掉 .tmp，可以再试", "peach"),
    ("notified: false", "仍然算保存成功", "note"),
]
labels = ["不合规矩", "已被占住", "点了取消", "写失败", "发不出去"]
for i, ((t, n, r), src, label) in enumerate(zip(outs, ids, labels)):
    out = d.box(FX, 100 + i * GAP, FW, H, t, n, role=r)
    d.edge(src, out, label, src="R", dst="L")

d.text(40, 604, 730, 24, "读图：前四关失败就结束并放开 Saving；通知在保存之后，失败不会倒退。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
