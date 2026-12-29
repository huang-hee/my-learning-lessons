"""配图：run、job、execution、attempt、lease 一层套一层的关系。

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
NAME = os.path.join(HERE, "records")

d = Diagram(
    "一张复核工单留下的五种记录",
    "第 1 轮三次都失败，人点了重新执行，第 2 轮成功",
    scheme="macaron",
)

run = d.box(40, 125, 130, 80, "run", "runId\n生成计划，等批准", role="peach")
d.group(230, 120, 570, 330, fill=d.t.soft)
job = d.box(250, 135, 250, 60, "job", "jobId · Go 接到的任务", role="key", sub_color=d.t.bg)
d.edge(run, job, "批准后", src="R", dst="L")

for x, title, note, attempts in (
    (250, "execution 第 1 轮", "自动开始", ((1, "失败", "bad"), (2, "失败", "bad"), (3, "失败，死信", "bad"))),
    (535, "execution 第 2 轮", "人工重新执行", ((1, "成功，出工单", "mint"),)),
):
    d.box(x, 215, 245, 56, title, note, role="lav")
    for number, result, role in attempts:
        y = 283 + (number - 1) * 52
        d.box(x, y, 245, 44, f"attempt {number} · {result}", role=role)

d.box(535, 335, 245, 96, "lease", "每次尝试领一张\n写着截止时间\n做完或到期就作废", role="apricot")

d.text(40, 470, 760, 24, "读图：自动重试只加 attempt，人工重新执行才加 execution，jobId 一直不变。", size=15, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
