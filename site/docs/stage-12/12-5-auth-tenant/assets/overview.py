"""鉴权和租户上下文流程。将 diagram-kit 的 scripts 目录加入 PYTHONPATH 后运行。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=26, subtitle_size=15, node_size=17, sub_size=14)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "鉴权与租户上下文",
    "Rust Edge 通过 Verifier 将 Bearer 凭据转换为后续请求可用的身份字段。",
    scheme="macaron",
)

diagram.band(40, 120, 910, 110, "受保护入口", "Rust Edge")
diagram.band(40, 290, 910, 110, "校验凭据", "Verifier")
diagram.band(40, 460, 910, 100, "可信身份")

request = diagram.box(190, 140, 200, 70, "GET /v1/me", "携带 Authorization", shape="pill")
parse = diagram.box(430, 140, 200, 70, "解析请求头", "提取 Bearer 令牌")
verifier = diagram.box(430, 310, 200, 70, "验证令牌", "Mock Verifier 查找凭据", role="key")
unauthorized = diagram.box(730, 310, 200, 70, "401 Unauthorized", "拒绝请求，不回显令牌", role="bad", shape="pill")
context = diagram.box(430, 475, 200, 70, "AuthContext", "subject · tenant · scopes", role="mint")

diagram.edge(request, parse, src="R", dst="L")
diagram.edge(parse, verifier, "格式正确", src="B", dst="T")
diagram.edge(parse, unauthorized, "缺失或格式错误", src="R", dst="T", points=[(830, 175)])
diagram.edge(verifier, unauthorized, "未知令牌", src="R", dst="L")
diagram.edge(verifier, context, "验证通过", src="B", dst="T")

bottom = diagram.panel(
    40, 590, 910, "课程示例",
    ["GET /v1/me 将解析出的身份字段返回为 JSON。公开探针 GET /healthz 无需凭据。"],
)
diagram.legend(40, bottom + 18, [("lav", "请求处理"), ("key", "身份验证"), ("mint", "身份字段"), ("bad", "鉴权失败")])
diagram.footer(40, bottom + 50, "读图：向下建立可信身份，向右结束未通过校验的请求。")

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
