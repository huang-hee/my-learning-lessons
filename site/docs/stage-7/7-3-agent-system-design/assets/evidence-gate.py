"""差旅制度核对的证据路径。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=22, sub_size=19, edge_label_size=17)
name = Path(__file__).with_name("evidence-gate")
diagram = Diagram("制度核对的证据路径", "从员工请求，到带出处的草稿或人工核对", scheme="macaron")

request = diagram.box(70, 130, 350, 84, "员工提交问题", "住宿日期、城市、是否例外", role="lav")
scope = diagram.box(70, 275, 350, 84, "服务端绑定检索范围", "按身份授权，锁定业务适用版本", role="lav")
retrieve = diagram.box(70, 420, 350, 84, "检索并回读原文", "用知识库、文档、版本定位", role="lav")
verify = diagram.box(70, 555, 350, 130, "证据足够且一致？", "区间、含义、权限、期限", role="lav", shape="diamond")
draft = diagram.box(70, 740, 350, 84, "提交草稿", "金额＋证据，等待人工确认", role="key")
handoff = diagram.box(560, 580, 260, 80, "转交人工", "带原因；只附可见证据", role="note")

diagram.edge(request, scope, "", src="B", dst="T")
diagram.edge(scope, retrieve, "", src="B", dst="T")
diagram.edge(retrieve, verify, "", src="B", dst="T")
diagram.edge(verify, draft, "是", src="B", dst="T")
diagram.edge(verify, handoff, "否", src="R", dst="L")
diagram.footer(70, 890, "权限缺失时跳过检索。复核或回读时按当前身份再次授权。")
diagram.save(str(name.with_suffix(".drawio")))
diagram.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=diagram.scale_for(4000))
