"""配图：练习里 Rename、Store、MemoryStore、AuditStore 的关系。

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
NAME = os.path.join(HERE, "store-relations")

d = Diagram("业务代码只认识 Store", "谁依赖接口，谁实现接口，谁又包着另一个 Store", scheme="macaron")

caller = d.box(40, 130, 200, 84, "Rename", "cmd/demo 的 business", role="peach")
store = d.box(330, 130, 220, 84, "Store 接口", "Put · Get", role="key", sub_color=d.t.bg)
memory = d.box(120, 330, 250, 96, "MemoryStore", "notes map 存笔记\nmu 保护 notes", role="lav")
audit = d.box(500, 330, 250, 96, "AuditStore", "嵌入一个 Store\nids 记写入过的 ID", role="mint")

d.edge(caller, store, "参数", src="R", dst="L")
d.edge(memory, store, "实现", src="T", dst="BL", dashed=True, points=[(245, 272), (385, 272)])
d.edge(audit, store, "实现", src="TL", dst="BR", dashed=True, points=[(562.5, 272), (495, 272)])
d.edge(audit, store, "里面装着", src="TR", dst="R", points=[(687.5, 172)], label_offset=-0.45)

d.legend(40, 456, [("edge", "使用"), ("edge-dashed", "有 Put 和 Get，满足接口")])
d.footer(40, 488, "读图：AuditStore 自己是一种 Store，里面又装着一个 Store，所以能包住 MemoryStore，也能一层包一层。", w=780)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
