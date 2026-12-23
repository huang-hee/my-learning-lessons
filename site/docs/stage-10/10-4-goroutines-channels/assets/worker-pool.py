"""配图：工作池：任务 channel、固定数量的 worker、结果 channel，以及每个 channel 由谁关闭。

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
NAME = os.path.join(HERE, "worker-pool")

d = Diagram("工作池：谁发送，谁关闭", "同时在做的任务，最多和 worker 一样多", scheme="macaron")

W, H = 200, 70
CX = 280  # 中间一列

producer = d.box(CX, 110, W, H, "生产者", "逐个放任务", role="lav")
jobs = d.box(CX, 240, W, 60, "jobs", "channel", role="mint", shape="pill")
left = d.box(130, 380, W, H, "worker 1", "for n := range jobs", role="key", sub_color=d.t.bg)
right = d.box(430, 380, W, H, "worker 2", "for n := range jobs", role="key", sub_color=d.t.bg)
results = d.box(CX, 530, W, 60, "results", "channel", role="mint", shape="pill")
collector = d.box(CX, 660, W, H, "收集者", "range results", role="lav")

d.edge(producer, jobs, src="B", dst="T")
d.edge(jobs, left, src="L", dst="T")
d.edge(jobs, right, src="R", dst="T")
d.edge(left, results, src="B", dst="L")
d.edge(right, results, src="B", dst="R")
d.edge(results, collector, src="B", dst="T")

d.box(530, 110, 190, H, "放完就 close(jobs)", "只有它发送", role="peach", size=15)
d.line(530, 145, 480, 145, dashed=True)
closer = d.box(530, 660, 190, H, "wg.Wait()", "再 close(results)", role="peach", size=15)
d.line(625, 660, 435, 590, dashed=True, arrow="block", points=[(625, 625), (435, 625)])

d.text(30, 246, 200, 48, "扇出：一个 channel，\n几个 worker 抢着取", size=14, color=d.t.text)
d.text(30, 538, 200, 48, "扇入：几个 worker，\n发进同一个 channel", size=14, color=d.t.text)

d.text(40, 756, 680, 24, "读图：results 有两个发送方，谁都不能单独关闭它，要等两个都结束。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
