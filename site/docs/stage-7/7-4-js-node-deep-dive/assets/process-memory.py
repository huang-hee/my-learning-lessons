"""配图：进程内存由哪几块组成，各自由哪个上限管。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = LessonDiagram("rss 里面有什么", "堆上限只管左边一块，容器上限管整个进程", scheme="macaron")
t = d.t
d.group(40, 110, 980, 360, "容器内存上限：超过就被系统杀掉，没有机会写日志", fill=t.soft, label_size=17)
d.group(70, 170, 640, 270, "rss：进程实际占用的物理内存", fill=t.bg, label_size=17)
d.box(95, 225, 270, 130, "V8 堆", "heapUsed：对象、闭包、字符串", role="lav")
d.box(385, 225, 300, 130, "堆外 external", "Buffer、ArrayBuffer\n其中 arrayBuffers 单独有数", role="peach")
d.box(95, 370, 590, 52, "代码、线程栈、原生库、分配器留着没还的", role="white")
d.box(740, 225, 250, 130, "同一个容器里别的进程", "也算在上限里", role="white")
d.panel(40, 495, 480, "--max-old-space-size", ["只限制左边的老生代。超过时 V8 报", "heap out of memory，然后退出。"], kind="note")
d.panel(540, 495, 480, "容器上限要留余地", ["堆上限先从容器的六七成试起，", "其余留给 Buffer 和线程栈。"], kind="note")
d.footer(40, 610, "读图：arrayBuffers 已经算在 external 里，不要再加一遍。")
export(d, NAME)
