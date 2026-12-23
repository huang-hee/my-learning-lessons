"""配图：通知在事务里登记，提交之后才送出。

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
NAME = os.path.join(HERE, "commit-notify")

d = Diagram("通知在提交之后才送出", "一条连接已经发到第 5 号，任务写入第 6 号事件", scheme="macaron")

s = d.seq(
    [
        ("run", "执行线程", "RunEvents", "mint"),
        ("db", "SQLite", "一个连接", "ext"),
        ("bus", "EventBus", "信号量", "peach"),
        ("push", "推送线程", "事件流", "apricot"),
    ],
    x0=50,
    y0=100,
    gap=205,
    head_w=165,
    head_h=60,
)
s.msg("push", "bus", "订阅，在第一次查库之前")
s.msg("push", "db", "查序号大于 5 的事件，没有")
s.msg("push", "bus", "等信号")
s.msg("run", "db", "开始事务，写入第 6 号事件")
s.self_msg("run", "登记通知，还没有送出", maxw=170)
s.msg("run", "db", "提交")
s.msg("run", "bus", "提交成功，送出通知，计数加一")
s.msg("bus", "push", "醒来", kind="return")
s.msg("push", "db", "查序号大于 5 的事件，读到第 6 号")
bottom = s.finish()

d.footer(50, bottom + 14, "读图：事务回滚时，登记的通知被丢掉，推送线程不会醒来。", w=760)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
