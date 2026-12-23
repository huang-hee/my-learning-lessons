"""配图：一次取消经过的三个线程。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=14, edge_label_size=15, panel_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "cancel-chain")

d = Diagram("取消从外到里传下去", "任务正在读模型的回复，用户点了停止", scheme="macaron")

COLS = [(40, "处理取消请求的线程"), (320, "执行任务的线程"), (600, "读模型回复的线程")]
for x, title in COLS:
    d.group(x, 100, 240, 420)
    d.text(x + 10, 108, 220, 26, title, size=16, bold=True, align="center")

a1 = d.box(60, 150, 200, 76, "1　写终态", "cancelled，事务提交", role="lav")
a2 = d.box(60, 266, 200, 76, "2　立标记", "stopped = true", role="lav")
a3 = d.box(60, 382, 200, 76, "3　interrupt()", "中断执行线程", role="peach")

b1 = d.box(340, 150, 200, 76, "等结果", "阻塞在 task.get", role="mint")
b2 = d.box(340, 266, 200, 76, "4　醒来", "InterruptedException", role="mint", size=17)
b3 = d.box(340, 382, 200, 76, "5　cancel(true)", "在 finally 里", role="peach")

c1 = d.box(620, 150, 200, 76, "读响应体", "阻塞在 read", role="apricot")
c2 = d.box(620, 382, 200, 76, "6　read 抛异常", "关闭连接，模型停下", role="apricot")

d.edge(a1, a2, src="B", dst="T")
d.edge(a2, a3, src="B", dst="T")
d.edge(b1, b2, src="B", dst="T")
d.edge(b2, b3, src="B", dst="T")
d.edge(c1, c2, src="B", dst="T")
d.edge(a3, b2, src="R", dst="L", points=[(300, 420), (300, 304)], key=True)
d.edge(b3, c2, src="R", dst="L", key=True)

d.text(330, 474, 220, 30, "看到 stopped，什么都不写", size=15, align="center")
d.legend(40, 544, [("lav", "数据库和标记"), ("peach", "发出中断"), ("mint", "执行线程"), ("apricot", "读流线程")])
d.footer(40, 576, "读图：中断只对一个线程有效，所以每一层都要把它传给下一层。", w=800)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
