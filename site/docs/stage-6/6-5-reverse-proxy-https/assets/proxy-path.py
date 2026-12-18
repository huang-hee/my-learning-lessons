"""一次 HTTPS 流式请求的两段连接。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=26, subtitle_size=16, node_size=17, sub_size=14, edge_label_size=14)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "一条流经过两段连接",
    "Nginx 在前一段处理 TLS，在后一段向 Node 请求同一条 SSE 流",
    scheme="macaron",
)

client = diagram.box(40, 130, 180, 86, "本机客户端", "信任本次实验 CA", role="lav")
proxy = diagram.box(320, 130, 180, 86, "Nginx", "按 URL 选路由", role="key")
server = diagram.box(600, 130, 180, 86, "Node 上游", "GET /events", role="mint")
diagram.edge(client, proxy, "HTTPS", src="RT", dst="LT")
diagram.edge(proxy, server, "HTTP", src="RT", dst="LT")
diagram.edge(server, proxy, "SSE 字节", src="LB", dst="RB", dashed=True)
diagram.edge(proxy, client, "SSE 字节", src="LB", dst="RB", dashed=True)

diagram.sticky(
    40, 264, 740, 67, "/buffered 保留响应缓冲；/stream 关闭响应缓冲。两条路由共用证书与上游。",
    role="note", size=16,
)
diagram.legend(40, 363, [("edge", "请求方向"), ("edge-dashed", "响应方向")])
diagram.footer(40, 396, "读图：从左往右看请求，从右往左看事件流。", w=740)

source = str(name.with_suffix(".drawio"))
diagram.save(source)
diagram.export(source, str(name.with_suffix(".png")), scale=diagram.scale_for(4200))
