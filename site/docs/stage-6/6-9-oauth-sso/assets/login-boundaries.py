"""绘制授权码往返及三份会话的归属。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=21, sub_size=17, edge_label_size=18)
name = Path(__file__).with_suffix("")
diagram = Diagram("一次身份确认，两份应用会话", "每个应用分别完成授权码交换并保存自己的会话", scheme="macaron")

idp = diagram.box(290, 111, 300, 84, "身份方", "org_login · 身份方会话", role="key")
travel = diagram.box(40, 351, 300, 84, "差旅应用", "app_session · /travel", role="mint")
finance = diagram.box(540, 351, 300, 84, "财务应用", "app_session · /finance", role="mint")

diagram.edge(travel, idp, "① 请求授权", src="T", dst="L", points=[(190, 153)])
diagram.edge(idp, travel, "② 返回授权码", src="BL", dst="TR", points=[(365, 269), (265, 269)], dashed=True)
diagram.edge(finance, idp, "③ 复用身份方会话", src="T", dst="R", points=[(690, 153)])
diagram.edge(idp, finance, "④ 返回另一枚授权码", src="BR", dst="TL", points=[(515, 269), (615, 269)], dashed=True)

diagram.sticky(40, 473, 368, 86, "应用退出时，应用删除自己的会话，并撤销自己的刷新令牌。", role="note", size=17)
diagram.sticky(472, 473, 368, 86, "身份方会话仍在时，再次请求授权可以跳过身份确认。", role="note", size=17)
diagram.legend(40, 594, [("edge", "经浏览器发起授权"), ("edge-dashed", "经浏览器回到应用")])
diagram.footer(40, 635, "读图：应用收到授权码后，由各自的服务端带上 verifier 和客户端密钥换取令牌。", w=800)

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=diagram.scale_for(4000))
