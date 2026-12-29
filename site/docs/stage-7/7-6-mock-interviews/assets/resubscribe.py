"""配图：StrictMode 装两次面板时，连接怎样接上。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = LessonDiagram("面板装上、卸载、又装上", "开发时 StrictMode 会马上走一遍，平时离开页面再回来也一样", scheme="macaron")
PARTS = [
    ("panel", "面板", "", "lav"),
    ("feed", "RunFeed", "", "key"),
    ("server", "服务端", "", "mint"),
]
s = d.seq(PARTS, x0=120, y0=120, gap=330, head_w=170)
s.msg("panel", "feed", "subscribe")
s.msg("feed", "server", "从第 0 条之后开始推")
s.msg("server", "feed", "第 1、2 条", kind="ret")
s.msg("panel", "feed", "卸载：退订")
s.msg("feed", "server", "没有面板了，关掉连接")
s.note("server", "server", "第 3 条已经在路上", kind="note", pad=110)
s.msg("panel", "feed", "又装上：subscribe")
s.msg("feed", "server", "从第 2 条之后开始推")
s.msg("server", "feed", "旧连接送来第 3 条", kind="ret")
s.note("feed", "feed", "不是现在这条连接，丢掉", kind="bad", pad=130)
s.msg("server", "feed", "新连接送来第 3 条", kind="ret")
s.msg("feed", "panel", "换成新的快照，通知")
s.finish()
d.footer(40, s.y + 40, "读图：断点和文字留在 RunFeed 里，面板走了也不清空。连接换过，就只认新的那一条。")
export(d, NAME)
