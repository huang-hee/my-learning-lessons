"""配图：一次导出里数据经过哪些缓冲，慢在哪里、停在哪里。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = LessonDiagram("客户端不读，应该停在哪里", "满的信号从右往左传，一直传到取数的地方", scheme="macaron")
t = d.t
cursor = d.box(40, 150, 180, 100, "数据库游标", "一行一行取", role="mint")
buf = d.box(330, 150, 200, 100, "响应的缓冲", "在 Node 进程里", role="lav")
kernel = d.box(640, 150, 200, 100, "系统的缓冲", "一共几 MB", role="white")
client = d.box(950, 150, 160, 100, "客户端", "停下来不读", role="bad")
d.edge(cursor, buf, "一行", src="R", dst="L")
d.edge(buf, kernel, "字节", src="R", dst="L")
d.edge(kernel, client, "网络", src="R", dst="L")
stop = d.box(330, 340, 200, 80, "write 返回 false", "满了", role="note")
wait = d.box(40, 340, 180, 80, "暂停取数", "等 drain", role="note")
d.edge(buf, stop, "", src="B", dst="T", dashed=True)
d.edge(stop, wait, "", src="L", dst="R", dashed=True)
d.edge(wait, cursor, "", src="T", dst="B", dashed=True)
d.panel(640, 320, 470, "不管返回值，继续写", ["写不出去的行全留在「响应的缓冲」里，", "这一格没有上限，进程内存跟着涨。"], kind="note")
d.footer(40, 460, "读图：实线是数据，虚线是「先别取了」的信号。")
export(d, NAME)
