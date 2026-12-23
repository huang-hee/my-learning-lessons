"""配图：get(AgentRunner) 时，容器先把构造器要的东西创建出来。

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
NAME = os.path.join(HERE, "recursive-create")

d = Diagram("get(AgentRunner) 引起的创建过程", "圆圈里的数字是先后顺序", scheme="macaron")

get = d.box(40, 116, 210, 58, "get(AgentRunner)", "singletons 里没有", role="key", sub_color=d.t.bg)
runner = d.box(300, 116, 290, 58, "AgentRunner 的构造器", "要 SearchTool、NoteStore", role="lav")
search = d.box(120, 270, 270, 58, "SearchTool 的构造器", "要 NoteStore", role="lav")
again = d.box(480, 270, 270, 58, "NoteStore", "singletons 里已有，直接用", role="white")
store = d.box(120, 424, 270, 58, "MemoryNoteStore 的构造器", "没有参数", role="mint")

d.edge(get, runner, src="R", dst="L")
d.edge(runner, search, src=(0.3, 1), dst="T", points=[(387, 222), (255, 222)])
d.edge(runner, again, src=(0.7, 1), dst="T", points=[(503, 222), (615, 222)])
d.edge(search, store, src="B", dst="T")
d.badge(242, 184, 1)
d.badge(602, 184, 4)
d.badge(242, 364, 2)
d.text(276, 186, 110, 24, "先建它", size=14)
d.text(636, 186, 130, 24, "再要一次", size=14)
d.text(276, 366, 200, 24, "它也有依赖，先建依赖", size=14)

d.badge(410, 440, 3)
d.text(444, 424, 330, 58, "没有依赖了，new 出来，记进 singletons，\n一层层返回，完成 SearchTool、AgentRunner", size=14)

d.text(40, 512, 740, 26, "读图：创建的顺序和依赖的方向相反，最底下的最先建好。两处要的 NoteStore 是同一个。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
