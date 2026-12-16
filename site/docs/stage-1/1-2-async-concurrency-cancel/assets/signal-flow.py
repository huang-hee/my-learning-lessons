"""配图：runOne 怎么把「整批取消」和「单个超时」合成一个 signal 交给任务，任务失败后怎么分出三种结果。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=14, edge_label_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "signal-flow")

d = Diagram("一个任务收到的 signal 从哪来", "整批取消和单个超时合成一个信号；任务失败后按顺序分出三种结果", scheme="macaron")

outer = d.box(40, 140, 260, 80, "调用方的 signal", "run(tasks, { signal })\n整批取消", role="peach")
timeout = d.box(40, 260, 260, 80, "AbortSignal.timeout", "任务开始时创建\n从这一刻计时", role="apricot")
anyb = d.box(380, 200, 200, 80, "AbortSignal.any", "任何一个取消\n它就取消", role="key")
task = d.box(660, 200, 300, 80, "task(combined)", "交给 fetch：中止时\n连接被断开", role="lav")

d.edge(outer, anyb, src="R", dst="LT")
d.edge(timeout, anyb, src="R", dst="LB")
d.edge(anyb, task, "combined", src="R", dst="L")

# 任务失败后的判断顺序
Y2 = 420
q1 = d.box(660, Y2, 300, 70, "调用方的 signal\n已取消？", role="white", shape="rect")
q2 = d.box(660, Y2 + 130, 300, 70, "超时的 signal\n已取消？", role="white", shape="rect")
r_aborted = d.box(380, Y2, 200, 70, "aborted", "整批取消", role="peach")
r_timeout = d.box(380, Y2 + 130, 200, 70, "timeout", "单个超时", role="apricot")
r_error = d.box(660, Y2 + 260, 300, 70, "error", "任务自己出的错", role="bad")
r_ok = d.box(1040, 200, 180, 80, "fulfilled", "带上返回值", role="ok")

d.edge(task, r_ok, "成功", src="R", dst="L")
d.edge(task, q1, "抛出异常", src="B", dst="T")
d.edge(q1, r_aborted, "是", src="L", dst="R")
d.edge(q1, q2, "否", src="B", dst="T")
d.edge(q2, r_timeout, "是", src="L", dst="R")
d.edge(q2, r_error, "否", src="B", dst="T")

d.text(40, Y2 + 20, 320, 120, "先判断整批取消：取消时超时的\nsignal 也可能刚好到点，\n按用户的操作算。", size=15, color=d.t.muted)
d.text(40, Y2 + 360, 1180, 48, "读图：任何一个 signal 取消，任务都会被中止；失败时按「整批取消 → 单个超时 → 任务自己的错」的顺序分类。", size=15, color=d.t.muted, valign="top")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
