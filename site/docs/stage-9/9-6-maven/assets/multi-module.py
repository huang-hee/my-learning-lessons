"""配图：多模块工程里的三种关系：聚合、继承、依赖。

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
NAME = os.path.join(HERE, "multi-module")

d = Diagram("父工程和模块之间的三种关系", "三种关系各写在不同的地方，互相不能代替", scheme="macaron")

root = d.box(290, 116, 300, 84, "notes-parent", "packaging 是 pom，没有代码", role="lav")
core = d.box(60, 370, 260, 84, "notes-core", "Note、NoteFile、HtmlExporter", role="apricot")
cli = d.box(560, 370, 260, 84, "notes-cli", "App、PromptTemplate", role="apricot")
d.edge(root, core, "modules：一起构建", src="L", dst="T", points=[(190, 158)])
d.edge(root, cli, "modules：一起构建", src="R", dst="T", points=[(690, 158)])
d.edge(core, root, "parent：沿用配置", src="R", dst=(0.2, 1), points=[(350, 412)], dashed=True)
d.edge(cli, root, "parent：沿用配置", src="L", dst=(0.8, 1), points=[(530, 412)], dashed=True)
d.edge(cli, core, "dependency：用它的类", src="B", dst="B", points=[(690, 498), (190, 498)])

d.box(60, 540, 760, 62, "构建顺序：notes-parent → notes-core → notes-cli", "被依赖的先构建，不看 modules 里的书写顺序", role="mint")
d.legend(40, 630, [("lav", "父工程"), ("apricot", "模块"), ("mint", "Maven 算出来的顺序")])
d.footer(40, 662, "读图：只写 modules，模块不会沿用父工程的配置；只写 parent，在根目录构建时不会带上这个模块。", w=800)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
