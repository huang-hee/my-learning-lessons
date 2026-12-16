"""配图：Worker 线程、子进程、集群三种方式各是什么结构，怎么通信。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import LessonDiagram, export

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "three-ways")

d = LessonDiagram(
    "把工作挪出主线程的三种方式",
    "Worker 线程在同一个进程里；子进程和集群各开新的进程",
    scheme="macaron",
)

COL_W, GAP, TOP = 310, 25, 120
cols = [20 + i * (COL_W + GAP) for i in range(3)]
H = 410

# ---- Worker 线程 ----
x = cols[0]
d.group(x, TOP, COL_W, H, "Worker 线程", fill=d.t.soft)
d.group(x + 15, TOP + 45, COL_W - 30, 270, "一个进程", dashed=True)
main = d.box(x + 35, TOP + 85, COL_W - 70, 60, "主线程", "自己的 V8 堆和事件循环", role="lav")
w1 = d.box(x + 35, TOP + 225, COL_W - 70, 60, "工作线程", "也有自己的堆和事件循环", role="peach")
d.edge(main, w1, "postMessage：复制、\n转移或共享内存", src="B", dst="T")
d.text(x + 15, TOP + 325, COL_W - 30, 95, "适合：算得久的 JavaScript\n代价：每个线程有自己的堆，\n启动和传大数据都要时间", size=15, valign="top")

# ---- 子进程 ----
x = cols[1]
d.group(x, TOP, COL_W, H, "子进程", fill=d.t.soft)
parent = d.box(x + 35, TOP + 60, COL_W - 70, 60, "Node 进程", "spawn / execFile / fork", role="lav")
child = d.box(x + 35, TOP + 225, COL_W - 70, 60, "另一个程序", "git、python、另一个 node……", role="mint")
d.edge(parent, child, "标准输入、输出、错误\n（管道）", src="B", dst="T")
d.text(x + 15, TOP + 325, COL_W - 30, 95, "适合：运行别的程序、隔离出错\n代价：一个完整的进程，内存不共享", size=15, valign="top")

# ---- 集群 ----
x = cols[2]
d.group(x, TOP, COL_W, H, "集群（cluster）", fill=d.t.soft)
primary = d.box(x + 35, TOP + 60, COL_W - 70, 60, "主进程", "接受连接，轮流分配", role="lav")
bw = (COL_W - 90) / 3
workers = [d.box(x + 35 + i * (bw + 10), TOP + 225, bw, 60, f"进程 {i + 1}", role="apricot") for i in range(3)]
for i, w in enumerate(workers):
    d.edge(primary, w, "新连接" if i == 1 else None, src=(0.2 + 0.3 * i, 1), dst="T")
d.text(x + 15, TOP + 325, COL_W - 30, 95, "适合：一台机器上用满多个核\n同一个服务的多份副本，各自独立", size=15, valign="top")

d.footer(20, TOP + H + 20, "读图：线程之间不共享 JavaScript 对象，只能传消息；进程之间连内存都不共享。", w=3 * COL_W + 2 * GAP)
export(d, NAME)
