"""配图：context 树：取消往下传，值往上找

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
NAME = os.path.join(HERE, "context-tree")

d = Diagram("取消只往下传", "对应 tree 示例的第 ② 段：调用 cancelSearch() 之后", scheme="macaron")
OK, BAD = "mint", "bad"
W, H = 250, 66

bg = d.box(265, 110, W, H, "context.Background()", "整棵树的根，永远不会取消", role="ext")
req = d.box(265, 226, W, H, "request", "WithTimeout，Err() 是 nil", role=OK)
search = d.box(90, 342, W, H, "search", "Err() 是 context canceled", role=BAD)
model = d.box(440, 342, W, H, "model", "WithCancel，Err() 是 nil", role=OK)
notes = d.box(90, 458, W, H, "notes", "Err() 是 context canceled", role=BAD)

d.edge(bg, req, src="B", dst="T")
d.edge(req, search, src=(0.25, 1), dst="T")
d.edge(req, model, src=(0.75, 1), dst="T")
d.edge(search, notes, "取消传到下级", src="B", dst="T", key=True)

d.text(440, 446, 330, 92, "旁边的 model 和上面的 request 都不受影响。\n要让上一层知道，靠函数返回 error。\nctx.Value 的查找方向相反：从自己往根找。", size=14)
d.legend(90, 552, [(OK, "还有效"), (BAD, "已经取消"), ("edge", "由上面派生出下面"), ("edge-key", "取消的方向")])
d.footer(90, 584, "读图：从被取消的那个往下，整棵子树一起取消；往上、往旁边都不传。", w=700)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
