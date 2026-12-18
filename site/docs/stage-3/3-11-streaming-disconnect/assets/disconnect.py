"""画出浏览器断开到模型停止生成的路径。

将 diagram-kit 的 scripts 目录加入 PYTHONPATH 后运行，通过 draw.io 导出。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=22, sub_size=17)

asset = Path(__file__).with_suffix("")
diagram = Diagram(
    "客户端断开后，谁停止模型生成？",
    "请求取消与上游连接清理沿同一条链传递",
    scheme="macaron",
)

browser = diagram.box(54, 130, 380, 74, "浏览器", "AbortController.abort()", role="ext")
server = diagram.box(54, 272, 380, 74, "Uvicorn", "发现下游 HTTP 连接断开", role="lav")
gateway = diagram.box(
    54, 414, 380, 74, "FastAPI / Starlette", "取消发送任务，退出响应对象", role="lav"
)
upstream = diagram.box(
    54, 556, 380, 74, "模拟模型", "看到上游连接关闭，停止生成", role="mint"
)

for origin, target, y, title, sub in (
    (browser, server, 214, "连接断开", "客户端停止读取"),
    (server, gateway, 356, "http.disconnect", "框架通知发送任务"),
    (gateway, upstream, 498, "清理上游", "取消读取，再等待 aclose()"),
):
    diagram.edge(origin, target, src="B", dst="T", key=True)
    diagram.text(273, y, 330, 24, title, size=18, bold=True)
    diagram.text(273, y + 25, 330, 22, sub, size=16, color=diagram.t.muted)

diagram.legend(54, 660, [("ext", "客户端"), ("lav", "本课网关"), ("mint", "上游")])
diagram.footer(54, 696, "读图：断开只有传到上游，才会停掉原本还在运行的请求。", w=630)
diagram.save(str(asset.with_suffix(".drawio")))
diagram.export(
    str(asset.with_suffix(".drawio")),
    str(asset.with_suffix(".png")),
    scale=diagram.scale_for(4200),
)
