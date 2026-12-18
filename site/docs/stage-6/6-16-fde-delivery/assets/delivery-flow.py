"""差旅核对从提交请求到人工决定。"""

from pathlib import Path

from drawio_kit import Diagram, TOKENS

TOKENS.update(node_size=20, sub_size=17, edge_label_size=16)

name = Path(__file__).with_name("delivery-flow")
diagram = Diagram("差旅核对的三个出口", "先核对范围和证据，再把草稿交给审核人", scheme="macaron")
request = diagram.box(60, 115, 290, 78, "读取试点请求", "用课程角色校验访问权限", role="lav")
deny = diagram.box(425, 115, 250, 78, "拒绝访问", "不返回证据或草稿", role="bad")
check = diagram.box(60, 267, 290, 100, "可以核对吗？", "范围、例外、金额、证据", role="lav", shape="diamond")
manual = diagram.box(425, 278, 250, 78, "交给差旅经办人", "只提供转人工原因", role="note")
draft = diagram.box(60, 444, 290, 78, "生成待审草稿", "出处、单晚金额、发布代次", role="key")
decision = diagram.box(60, 604, 290, 78, "人工批准或拒绝", "核验身份、草稿状态和代次", role="lav")

diagram.edge(request, deny, "越权", src="R", dst="L")
diagram.edge(request, check, "有权限", src="B", dst="T")
diagram.edge(check, manual, "否", src="R", dst="L")
diagram.edge(check, draft, "是", src="B", dst="T")
diagram.edge(draft, decision, "递交审核", src="B", dst="T")
diagram.footer(60, 720, "发布切换与回退都产生新代次，旧草稿须重新核对。", w=610)

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=diagram.scale_for(4300))
