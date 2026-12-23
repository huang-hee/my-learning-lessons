"""配图：实体的四种状态，以及各由什么操作转换。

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
NAME = os.path.join(HERE, "entity-states")

d = Diagram("一个实体的四种状态", "只有「受管」的对象，修改才会自动写进数据库", scheme="macaron")
d.group(290, 112, 270, 440, "持久化上下文（一个事务一份）")
new = d.box(40, 170, 170, 84, "新建", "new 出来，还没有存", role="ext")
managed = d.box(315, 170, 220, 84, "受管", "Hibernate 记着它查出来时的样子", role="mint")
removed = d.box(315, 430, 220, 84, "已删除", "提交时执行 delete", role="peach")
detached = d.box(650, 170, 190, 84, "游离", "改它没有人知道", role="apricot")
db = d.box(40, 430, 170, 84, "数据库", "sessions 表", role="lav")
d.edge(new, managed, "persist", src="R", dst="L")
d.edge(managed, detached, "事务结束", src=(1, 0.3), dst=(0, 0.3))
d.edge(detached, managed, "merge", src=(0.5, 1), dst=(0.85, 1), points=[(745, 312), (502, 312)])
d.edge(managed, removed, "remove", src=(0.62, 1), dst=(0.62, 0))
d.edge(db, managed, "find、查询", src=(0.3, 0), dst=(0.12, 1), points=[(91, 312), (341, 312)])
d.edge(managed, db, "提交时：有变化就 update", src=(0.36, 1), dst=(0.75, 0), points=[(394, 372), (167, 372)], dashed=True)
d.edge(removed, db, "delete", src="L", dst="R")
d.footer(40, 590, "读图：脏检查指的是虚线这一步。提交时把受管对象和查出来时的样子逐个字段比较，不一样就生成 update，不需要调用 save。", w=800)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
