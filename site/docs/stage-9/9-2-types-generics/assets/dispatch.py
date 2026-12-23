"""配图：一次调用分两步决定：编译时按静态类型选重载，运行时按实际对象选重写。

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
NAME = os.path.join(HERE, "dispatch")

d = Diagram("调用哪个方法，分两次决定", "Event event = failed;  logger.log(event);", scheme="macaron")

d.group(40, 100, 790, 218)
d.text(60, 110, 750, 26, "编译时：看变量声明的类型，选重载", size=16, bold=True)
var = d.box(60, 190, 210, 66, "event", "声明为 Event", role="lav")
log_event = d.box(480, 150, 330, 66, "log(Event event)", "选中", role="ok")
d.box(480, 236, 330, 66, "log(Failed failed)", "对象其实更合适，但编译器看不到", role="pending")
d.edge(var, log_event, label="参数类型匹配", src="R", dst="L")

d.group(40, 338, 790, 218)
d.text(60, 348, 750, 26, "运行时：看对象真正的类型，选重写", size=16, bold=True)
call = d.box(60, 428, 210, 66, "event.describe()", "对象是 new Failed()", role="lav")
d.box(480, 388, 330, 66, "Event.describe()", "被改写了，不会执行", role="pending")
failed = d.box(480, 474, 330, 66, "Failed.describe()", "执行这一个", role="ok")
d.edge(call, failed, label="按对象查找", src="R", dst="L")

d.legend(40, 576, [("lav", "调用的写法"), ("ok", "选中的方法"), ("pending", "没选中的方法")])
d.footer(40, 608, "读图：重载写进字节码后就定了；重写每次调用都看对象，所以同一行代码能有不同结果。", w=790)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
