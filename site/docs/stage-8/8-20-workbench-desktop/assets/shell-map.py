"""配图：工作台桌面版的分工：页面、Rust 命令、系统资源

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=14, edge_label_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "shell-map")

d = Diagram("页面换掉两处，其余原样", "左边来自 5.18，中间是本课要写的，右边只有 Rust 能碰", scheme="macaron")

d.group(20, 96, 236, 482, "React 页面")
d.group(286, 96, 236, 482, "Tauri 命令")
d.group(552, 96, 220, 482, "本机资源")

rows = [
    ("desktopKnowledge", "提问、看原文", "ask_policy\nread_policy", "只读内存", "离线制度", "编译在程序里"),
    ("DesktopRunEngine", "批准并生成", "save_report", "核对、请用户确认", "系统确认框、通知", "页面点不到"),
    ("DesktopPanel", "本地核对报告", "list_reports", "跳过坏文件", "reports 目录", "一份报告一个文件"),
    ("DesktopPanel", "检查、安装、重启", "check_update 等", "8.19 写过的流程", "更新服务", "清单和签名"),
]
saves = None
for i, (a, an, b, bn, c, cn) in enumerate(rows):
    y = 146 + i * 106
    one = d.box(36, y, 204, 80, a, an, role="peach")
    two = d.box(302, y, 204, 80, b, bn, role="lav")
    three = d.box(568, y, 188, 80, c, cn, role="mint")
    d.edge(one, two, src="R", dst="L")
    d.edge(two, three, src="R", dst="L")
    if i == 1:
        saves = two
    if i == 2:
        d.edge(saves, three, points=[(537, 312), (537, 378)], src=(1, 0.75), dst=(0, 0.25))

d.text(20, 594, 752, 24, "读图：save_report 先等确认框，再写进 reports 目录，所以有两条线。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
