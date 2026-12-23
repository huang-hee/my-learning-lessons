"""配图：一次等待里 poll、Pending、唤醒、再次 poll 的往返。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=18, sub_size=15, edge_label_size=16)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "poll-roundtrip")

d = Diagram("等一份响应，poll 两次", "没有好就先返回，好了由 Waker 叫人回来", scheme="macaron")
s = d.seq(
    [
        ("rt", "Tokio 运行时", "决定下一个 poll 谁", "key"),
        ("task", "抓取任务", "fetch_policy 的 Future", "lav"),
        ("net", "socket", "操作系统管着", "mint"),
    ],
    x0=36,
    y0=120,
    gap=250,
    head_w=200,
    head_h=62,
)
s.msg("rt", "task", "poll")
s.msg("task", "net", "读响应，登记 Waker")
s.msg("net", "task", "还没有数据", kind="ret")
s.msg("task", "rt", "Pending", kind="ret")
s.note("rt", "task", "线程空出来，去 poll 别的任务；都在等就睡着", width=400)
s.msg("net", "rt", "数据到了\u3000\u3000wake()")
s.msg("rt", "task", "再次 poll，从 await 处继续")
s.msg("task", "net", "再读一次")
s.msg("net", "task", "响应内容", kind="ret")
s.msg("task", "rt", "Ready(正文)", kind="ret")
bottom = s.finish()
d.footer(36, bottom + 20, "读图：第 4 步到第 6 步之间，这个任务不占用任何线程。没有第 5 步，就不会有第 6 步。", w=700)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
