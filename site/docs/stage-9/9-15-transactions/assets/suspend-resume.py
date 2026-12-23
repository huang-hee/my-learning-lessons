"""配图：REQUIRES_NEW：外层事务挂起，内层用另一个连接，内层提交后外层恢复。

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
NAME = os.path.join(HERE, "suspend-resume")

d = Diagram("REQUIRES_NEW：外层挂起，内层另借一个连接", "finishWithAudit 里先调用 audit，再在 append 里失败", scheme="macaron")
d.text(40, 112, 120, 28, "请求线程", size=15, bold=True)
d.text(40, 232, 120, 40, "连接 1<br>外层事务", size=15, bold=True, html=True)
d.text(40, 342, 120, 40, "连接 2<br>内层事务", size=15, bold=True, html=True)
o1 = d.box(170, 104, 170, 62, "外层执行", "写 r2 的状态", role="mint")
i1 = d.box(370, 104, 190, 62, "内层执行", "audit 写一行", role="apricot")
o2 = d.box(590, 104, 210, 62, "外层继续", "append 抛出异常", role="mint")
d.edge(o1, i1, src="R", dst="L")
d.edge(i1, o2, src="R", dst="L")
a1 = d.box(170, 222, 170, 62, "开始", "借出连接 1", role="lav")
a2 = d.box(370, 222, 190, 62, "挂起", "连接 1 不还，也不用", role="ext")
a3 = d.box(590, 222, 210, 62, "恢复，然后回滚", "r2 的状态撤销", role="peach")
d.edge(a1, a2, src="R", dst="L")
d.edge(a2, a3, src="R", dst="L")
b1 = d.box(370, 332, 190, 62, "借出、写入、提交", "audit-r2 留下了", role="lav")
d.edge(i1, a2, src="B", dst="T", dashed=True)
d.edge(a2, b1, "占着一个，再借一个", src="B", dst="T", key=True)
d.edge(o1, a1, src="B", dst="T", dashed=True)
d.edge(o2, a3, src="B", dst="T", dashed=True)
d.panel(40, 430, 760, "连接池只有 1 个连接时", ["中间这一段要同时拿着两个连接。连接 1 在自己手里，要等 audit 返回才会还；", "audit 又在等连接 1 还回来。谁也等不到，直到借连接超时，抛出 CannotCreateTransactionException。"], kind="note")
d.footer(40, 530, "读图：两个事务互不影响，外层回滚时，内层已经提交的那一行还在。", w=760)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
