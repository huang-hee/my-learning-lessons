"""配图：一个 Node 进程里有什么，三类工作各由谁执行。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import LessonDiagram, export

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "process-structure")

d = LessonDiagram(
    "一个 Node 进程里有什么",
    "JavaScript 只在主线程上执行；等网络数据靠操作系统通知，文件、DNS、哈希、压缩交给线程池",
    scheme="macaron",
)

W = 980
LABEL_W = 150
X = 20
# ---- 主线程 ----
Y1, H1 = 130, 200
d.band(X, Y1, W, H1, "主线程", "只有一个", label_w=LABEL_W)
bx = X + LABEL_W + 20
v8 = d.box(bx, Y1 + 20, 250, 70, "V8", "执行 JavaScript、回收内存", role="lav")
mods = d.box(bx, Y1 + 110, 250, 70, "内置模块", "fs、crypto、net…… 的 C++ 部分", role="lav")
loop = d.box(bx + 330, Y1 + 20, 300, 160, "事件循环（libuv）", "有回调可以执行了，\n就交给 V8 执行；\n没有就等着", role="mint")

# ---- 线程池 ----
Y2, H2 = Y1 + H1 + 50, 150
d.band(X, Y2, W, H2, "线程池", "libuv，默认 4 个", label_w=LABEL_W)
threads = []
tw = 150
for i in range(4):
    threads.append(
        d.box(bx + i * (tw + 22), Y2 + 20, tw, 64, f"线程 {i + 1}", "做完一件取下一件", role="peach")
    )
d.text(bx + 172, Y2 + 96, 620, 44, "fs 异步方法、dns.lookup、pbkdf2 / scrypt、zlib 异步方法", size=17)

# ---- 操作系统 ----
Y3, H3 = Y2 + H2 + 30, 130
d.band(X, Y3, W, H3, "操作系统", None, label_w=LABEL_W)
disk = d.box(bx, Y3 + 20, 330, 90, "磁盘、DNS 解析", "线程池里的线程调用它们，一直等到有结果", role="ext")
osn = d.box(bx + 360, Y3 + 20, 420, 90, "epoll / kqueue / IOCP", "一次告诉事件循环：哪些套接字有数据了、可以写了", role="sage")

d.edge(threads[2], loop, "做完，回调排回来", src=(0.5, 0), dst=(0.3, 1), dashed=True)
d.edge(loop, threads[3], "交出任务", src=(0.87, 1), dst=(0.5, 0))
RX = X + W + 30
d.edge(loop, osn, "登记套接字\n有数据时通知", src=(1, 0.3), dst=(1, 0.5), points=[(RX, Y1 + 68), (RX, Y3 + 65)], label_offset=-0.2, start_arrow="block")
d.edge(threads[0], disk, None, src=(0.5, 1), dst=(0.23, 0))

d.footer(X, Y3 + H3 + 20, "读图：主线程忙着执行 JavaScript 时，别的回调都得等；线程池 4 个线程都在忙时，新交来的文件、DNS、哈希任务只能排队。", w=W)

export(d, NAME)
