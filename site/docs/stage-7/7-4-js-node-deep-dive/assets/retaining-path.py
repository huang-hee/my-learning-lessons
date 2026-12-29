"""配图：任务结束以后，记录为什么还在内存里。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = LessonDiagram("谁还留着这条记录", "从根出发，只要走得到，就不会被回收", scheme="macaron")
t = d.t
root = d.box(40, 150, 150, 90, "根", "模块变量", role="white")
m = d.box(280, 150, 170, 90, "listeners", "Map", role="apricot")
fn = d.box(550, 150, 190, 90, "回调", "() => record.id", role="lav")
rec = d.box(850, 150, 200, 90, "record", "2000 步的明细", role="bad")
d.edge(root, m, "", src="R", dst="L")
d.edge(m, fn, "run-18", src="R", dst="L")
d.edge(fn, rec, "闭包", src="R", dst="L")
fn2 = d.box(550, 330, 190, 90, "改过的回调", "() => id", role="mint")
rec2 = d.box(850, 330, 200, 90, "record", "走不到，回收", role="white", dashed=True)
idv = d.box(280, 330, 170, 90, "id", "「run-18」", role="mint")
d.edge(fn2, idv, "闭包", src="L", dst="R")
d.panel(40, 460, 1010, "怎么查", ["在 DevTools 里比较两份快照，点开多出来的对象，看 Retainers。从对象往上，走到第一个你认得的名字。"], kind="note")
d.footer(40, 560, "读图：回调只用一个 id，抓住的却是整个 record。先取出 id，再写回调，这条线就断了。")
export(d, NAME)
