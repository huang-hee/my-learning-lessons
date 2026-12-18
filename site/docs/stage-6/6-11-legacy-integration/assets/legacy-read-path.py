"""画出 MCP 工具按版本读取差旅制度的路径。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=22, sub_size=17, edge_label_size=16)
name = Path(__file__).with_suffix("")
d = Diagram(
    "MCP 如何读旧库里的差旅制度",
    "例：查 expense-policy 第 2 版的住宿上限",
    scheme="macaron",
)

d.group(30, 170, 750, 530, "适配服务")
client = d.box(60, 102, 460, 58, "MCP 客户端", "tools/call 传入 version: 2", role="ext")
schema = d.box(60, 206, 460, 68, "校验参数", "version 必须是正整数", role="lav")
limiter = d.box(60, 333, 460, 68, "滑动窗口", "每秒最多放行两次查库", role="lav")
query = d.box(60, 460, 460, 84, "SQLite 只读连接", "绑定版本；限定 travel / expense-policy", role="key")
limit_note = d.box(552, 336, 208, 62, "请求过快", "返回等待毫秒", role="note")
data = d.box(60, 599, 460, 74, "适配证据字段", "保留金额分值；Unix 秒转 UTC", role="lav")
d.edge(client, schema, src="B", dst="T")
d.edge(schema, limiter, src="B", dst="T")
d.edge(limiter, query, src="B", dst="T")
d.edge(limiter, limit_note, src="R", dst="L")
d.edge(query, data, src="B", dst="T")
d.legend(45, 730, [("edge", "请求路径"), ("note", "限流结果"), ("key", "只读连接")])
d.footer(45, 768, "读图：按顺序校验、限流、查询；命中后才转换并返回证据。")
d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4100))
