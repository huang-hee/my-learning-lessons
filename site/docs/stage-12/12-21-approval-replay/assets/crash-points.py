"""配图：一次投递里进程可能退出的三个位置。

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
NAME = os.path.join(HERE, "crash-points")

d = Diagram("在哪里退出，会剩下什么？", "三个位置重启后都再投一次，工单只改一次", scheme="macaron")

s = d.seq(
    [
        ("cdb", "连接器数据库", "投递、审计", "ext"),
        ("conn", "连接器", "发送方", "apricot"),
        ("bench", "工作台", "接收方", "mint"),
        ("wdb", "工作台数据库", "事件号、工单、审计", "ext"),
    ],
    x0=50,
    y0=100,
    gap=220,
    head_w=170,
    head_h=60,
)
s.msg("conn", "bench", "发送 evt-1")
s.msg("bench", "wdb", "写三张表")
s.note("bench", "wdb", "① 提交之前：三张表都撤销")
s.msg("bench", "wdb", "提交")
s.note("bench", "wdb", "② 提交之后、回答之前：结果已经在库里")
s.msg("bench", "conn", "收到了", kind="ret")
s.note("cdb", "conn", "③ 记下之前：这一轮还是 pending")
s.msg("conn", "cdb", "记为 delivered")
bottom = s.finish()

d.footer(50, bottom + 14, "读图：①②③ 对连接器来说都是「不知道办没办成」，办法都是再投，由事件号认出重复。", w=830)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
