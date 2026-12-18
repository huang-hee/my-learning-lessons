"""工作流编辑器如何把拖动过程提交为一条历史。"""

import os
from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=23, sub_size=18, edge_label_size=18)
name = os.path.join(os.path.dirname(os.path.abspath(__file__)), "editor-history")
diagram = Diagram("一次拖动，一次撤销", "用户移动节点时，画布更新，历史只记下最终一步。", scheme="macaron")

for x, title in [(40, "开始拖动"), (382, "持续移动"), (724, "松开鼠标")]:
    diagram.band(x, 121, 274, 224, title)

start = diagram.box(62, 203, 228, 96, "旧文档 A", "记为拖动起点", role="lav")
preview = diagram.box(405, 203, 228, 96, "预览 P₁、P₂…", "只更新当前坐标", role="key")
finish = diagram.box(747, 203, 228, 96, "新文档 B", "历史新增一条 A → B", role="mint")
diagram.edge(start, preview, src="R", dst="L")
diagram.edge(preview, finish, src="R", dst="L")

bottom = diagram.panel(40, 382, 958, "撤销与分叉", [
    "撤销后，A 回到当前，B 进入可重做的未来。",
    "从 A 编辑出 C 后，C 成为当前，清空原来的未来 B。",
])
diagram.legend(40, bottom + 24, [("lav", "操作前"), ("key", "拖动预览"), ("mint", "操作后")])
diagram.footer(40, bottom + 61, "读图：重复收到拖动位置时，起点始终是 A。")

diagram.save(name + ".drawio")
diagram.export(name + ".drawio", name + ".png", scale=diagram.scale_for(4000))
