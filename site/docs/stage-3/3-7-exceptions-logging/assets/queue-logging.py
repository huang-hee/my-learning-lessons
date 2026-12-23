"""配图：日志先进队列，慢的写出放到后台线程。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(title_size=24, node_size=18, sub_size=15, edge_label_size=15)

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = Diagram("写日志的两段路", "快的在事件循环所在的线程做，慢的交给后台线程", scheme="macaron")

LEFT, RIGHT, W, H = 40, 440, 350, 80
d.group(LEFT, 104, W, 442)
d.group(RIGHT, 104, W, 442)
d.text(LEFT, 118, W, 26, "事件循环所在的线程", size=18, bold=True, align="center")
d.text(RIGHT, 118, W, 26, "QueueListener 的线程", size=18, bold=True, align="center")

call = d.box(LEFT + 20, 160, W - 40, H, "logger.info(…)", "请求处理函数里调用", role="slate")
handler = d.box(
    LEFT + 20, 292, W - 40, 100, "QueueHandler", "Filter 补上请求编号\nFormatter 转成 JSON 文本", role="mint"
)
back = d.box(LEFT + 20, 444, W - 40, H, "继续处理请求", "不等日志写完", role="slate")
line = d.box(RIGHT + 20, 302, W - 40, H, "队列", "排着等写出的记录", role="key")
sink = d.box(RIGHT + 20, 444, W - 40, H, "StreamHandler", "写文件、管道，慢在这里", role="peach")

d.edge(call, handler, src="B", dst="T")
d.edge(handler, back, src="B", dst="T")
d.edge(handler, line, src="R", dst="L", label="放入")
d.edge(line, sink, src="B", dst="T", label="逐条取出")

d.legend(40, 568, [("mint", "当场做完，很快"), ("key", "两个线程之间"), ("peach", "可能要等")])

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
