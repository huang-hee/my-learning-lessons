"""配图：异常从最底层往上走，在哪一层翻译，日志和调用方各看到什么。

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
NAME = os.path.join(HERE, "translate-layers")

d = Diagram("异常往上走，在哪一层翻译", "以「token 数写成了三十」为例", scheme="macaron")

L, W, H = 180, 330, 84
rows = [
    ("接口层", "ErrorResponses.toBody", "整个服务只在这里生成错误响应", "mint"),
    ("业务层", "Importer.importSession", "不接异常，只保证写了一半会回滚", "lav"),
    ("读写层", "SessionReader、ImportBatch", "把底层的异常翻译成业务的错误", "apricot"),
    ("外部", "文件、数据库、JDK", "异常最先在这里出现", "peach"),
]
nodes = []
for i, (layer, title, sub, role) in enumerate(rows):
    y = 116 + i * 156
    d.band(40, y, 520, H + 28, layer, label_w=110)
    nodes.append(d.box(L + 10, y + 14, W, H, title, sub, role=role))
passing = {3: "NumberFormatException", 2: "AgentException，带着 cause", 1: "AgentException，原样往上"}
for i, label in passing.items():
    d.edge(nodes[i], nodes[i - 1], src="T", dst="B")
    d.text(366, 116 + (i - 1) * 156 + 112, 300, 44, label, size=15, bold=True)

body = d.box(610, 116, 230, 112, "给调用方", "422，第 2 行的 token 数不是整数", role="key", sub_color=d.t.bg)
log = d.box(610, 300, 230, 100, "给日志", "完整的栈轨迹，包括 Caused by", role="lav")
d.edge(nodes[0], body, src="R", dst="L")
d.edge(body, log, "同一个异常", src="B", dst="T", dashed=True, arrow="none")

d.legend(40, 750, [("peach", "异常在这里出现"), ("apricot", "翻译"), ("mint", "生成响应"), ("key", "调用方看到的")])
d.footer(40, 782, "读图：IOException、SQLException 走不到读写层上面。上层不用知道数据存在文件里还是数据库里。", w=800)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
