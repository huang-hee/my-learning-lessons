"""配图：页面、链接、更新服务都在信任边界外，Rust 逐项核对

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
NAME = os.path.join(HERE, "trust-boundary")

d = Diagram("三个入口，都当成外人", "送进来的内容先核对，再碰文件和程序", scheme="macaron")

d.group(20, 96, 236, 386, "不可信", dashed=True)
d.group(296, 96, 236, 386, "Rust 核对")
d.group(572, 96, 200, 386, "要保护的东西")

rows = [
    ("页面", "名称和正文", "NoteName + 大小", "能力文件先拦一道", "notes 目录"),
    ("链接、第二次启动", "travel-notes://…", "协议、动作、名称", "不认识的直接忽略", "页面要打开哪篇"),
    ("更新服务", "清单和更新包", "版本 + 签名", "公钥编译在应用里", "程序文件"),
]
for i, (who, what, check, extra, goal) in enumerate(rows):
    y = 146 + i * 122
    a = d.box(36, y, 204, 80, who, what, role="peach")
    b = d.box(312, y, 204, 80, check, extra, role="lav")
    c = d.box(588, y, 168, 80, goal, role="mint")
    d.edge(a, b, src="R", dst="L")
    d.edge(b, c, src="R", dst="L")

d.text(20, 500, 752, 24, "读图：页面里的检查只为了提示用户，拦截必须发生在中间这一列。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
