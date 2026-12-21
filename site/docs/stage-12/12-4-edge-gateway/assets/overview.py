"""Axum 入口请求流程。将 diagram-kit 的 scripts 目录加入 PYTHONPATH 后运行。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=26, subtitle_size=15, node_size=17, sub_size=14)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "Axum Edge Gateway 的请求边界",
    "请求 ID 中间件给一次请求分配一个 ID，让成功和错误响应都能关联回这次请求。",
    scheme="macaron",
)

diagram.band(40, 120, 820, 110, "入口", "Rust Edge")
diagram.band(40, 310, 820, 110, "路由处理", "按方法和路径")
diagram.band(40, 480, 820, 100, "统一响应头")

router = diagram.box(190, 140, 210, 70, "Axum Router", "接收 HTTP 请求", shape="pill")
middleware = diagram.box(430, 140, 220, 70, "请求 ID 中间件", "生成 ID 并写入请求扩展", role="key")

health = diagram.box(190, 330, 180, 70, "GET /healthz", "公开探针 · 200", role="mint")
echo = diagram.box(450, 330, 180, 70, "POST /v1/echo", "200 · JSON 含 requestId", role="mint")
fallback = diagram.box(660, 330, 180, 70, "未知路径", "404 · JSON 含 requestId", role="bad")
response = diagram.box(430, 495, 220, 70, "HTTP 响应", "x-request-id 沿用同一个 ID", role="mint", shape="pill")

diagram.edge(router, middleware, src="R", dst="L")
diagram.edge(middleware, health, src="BL", dst="T", points=[(485, 255), (280, 255)])
diagram.edge(middleware, echo, src="B", dst="T")
diagram.edge(middleware, fallback, src="BR", dst="T", points=[(595, 255), (750, 255)])
diagram.edge(health, response, src="B", dst="TL", points=[(280, 455), (485, 455)])
diagram.edge(echo, response, src="B", dst="T")
diagram.edge(fallback, response, src="B", dst="TR", points=[(750, 455), (595, 455)])

bottom = diagram.panel(
    40, 610, 820, "健康检查",
    ["健康检查的 JSON 只返回状态，请求 ID 由响应头携带。"],
)
diagram.legend(40, bottom + 18, [("lav", "入口"), ("key", "分配 ID"), ("mint", "响应"), ("bad", "错误响应")])
diagram.footer(40, bottom + 50, "读图：先经过中间件，再按路由分支，最后统一写入响应头。")

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
