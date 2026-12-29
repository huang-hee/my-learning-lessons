"""配图：六个进阶方向，各自从哪些课接着走。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=14, edge_label_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))

NAME = os.path.join(HERE, "directions")

d = Diagram("六个方向，从学过的课接着走", "左边是已经学过的，右边是第一个小项目", scheme="macaron")

rows = [
    ("4.15、4.19", "评测与可观测", "接上评测的发布门槛", "mint"),
    ("4.6、2.15", "推理服务与成本", "缓存命中的对比表", "note"),
    ("5.12、5.14", "浏览器端推理", "离线的制度分类", "lav"),
    ("4.16、7.3", "多智能体编排", "一个和多个的对照", "apricot"),
    ("6.8、11.3", "平台工程", "集群里的金丝雀", "sage"),
    ("4.18、2.14", "安全与权限", "一组注入攻击用例", "peach"),
]
for i, (lessons, name, project, role) in enumerate(rows):
    y = 130 + i * 72
    a = d.box(30, y, 170, 54, lessons, role="white")
    b = d.box(270, y, 220, 54, name, role=role)
    c = d.box(560, y, 210, 54, project, role="white")
    d.edge(a, b, src="R", dst="L")
    d.edge(b, c, src="R", dst="L")

d.footer(30, 575, "读图：选一行做完，再看下一行。", w=740)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
