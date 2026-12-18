"""绘制编辑器状态到草稿与请求预览的路径。"""

import os
from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=22, sub_size=17, edge_label_size=16)

d = Diagram(
    "一份编辑器状态，两种输出",
    "保存可继续编辑的草稿，或生成业务请求预览",
    scheme="macaron",
)
d.group(24, 120, 660, 194, "编辑区")
source = d.box(146, 172, 416, 105, "Lexical EditorState", "普通文字 + 文档引用节点", role="key")
d.group(24, 340, 314, 208, "保存草稿")
d.group(370, 340, 314, 208, "预览请求")
draft = d.box(47, 425, 268, 84, "编辑器 JSON", "可见文字、节点类型、引用 ID", role="lav")
request = d.box(393, 425, 268, 84, "业务数据", "正文、知识库、文档 ID 和版本", role="lav")
d.edge(source, draft, "toJSON()", src="LB", dst="T")
d.edge(source, request, "read()", src="RB", dst="T")
d.sticky(24, 580, 660, 72, "恢复草稿时，parseEditorState 读回节点；请求预览只保留业务所需的字段。", role="note", size=17)
d.legend(24, 678, [("key", "共同来源"), ("lav", "输出"), ("edge", "读取方向")])
d.footer(24, 720, "选中的 @差旅制度 v2 同时保留可见标签与稳定的版本引用。")

name = os.fspath(Path(__file__).with_suffix(""))
d.save(name + ".drawio")
d.export(name + ".drawio", name + ".png", scale=d.scale_for(4300))
