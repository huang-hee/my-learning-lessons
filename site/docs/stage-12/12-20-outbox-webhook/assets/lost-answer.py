"""配图：回答丢了以后重投，工作台只写一次。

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
NAME = os.path.join(HERE, "lost-answer")

d = Diagram("回答丢了，再投一次", "evt-1001：工作台收到两次，只写一次", scheme="macaron")

s = d.seq(
    [
        ("edb", "企业数据库", "审批、outbox", "ext"),
        ("disp", "投递器", "企业这一侧", "apricot"),
        ("recv", "接收端", "工作台这一侧", "mint"),
        ("wdb", "工作台数据库", "inbox、结果", "ext"),
    ],
    x0=50,
    y0=100,
    gap=210,
    head_w=160,
    head_h=60,
)
s.note("edb", "edb", "事务 A 已提交", width=150)
s.msg("disp", "edb", "领取，30 秒内归我")
s.msg("disp", "recv", "发送，带签名")
s.msg("recv", "wdb", "事务 B：事件号和结果")
s.msg("recv", "disp", "202，丢在路上", kind="fail")
s.msg("disp", "edb", "等 7 秒后再试")
s.msg("disp", "edb", "时间到，再领一次")
s.msg("disp", "recv", "同一正文，新签名")
s.msg("recv", "wdb", "事件号已经有了")
s.msg("recv", "disp", "200", kind="ret")
s.msg("disp", "edb", "记为 sent")
bottom = s.finish()

d.footer(50, bottom + 14, "读图：投递器分不清「没送到」和「回答丢了」，两种都再投，由接收端去重。", w=800)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
