"""配图：ready_app 与 client 的创建、使用和收尾顺序。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=17, sub_size=15)
diagram = Diagram(
    "夹具先准备依赖，后清理依赖",
    "test_health 要 client，client 又需要 ready_app",
    scheme="macaron",
)

diagram.band(30, 104, 660, 185, "准备", "")
diagram.band(30, 306, 660, 96, "执行", "")
diagram.band(30, 419, 660, 185, "收尾", "")

app_open = diagram.box(165, 126, 480, 54, "ready_app 启动应用", "进入 lifespan，再 yield app", role="lav")
client_open = diagram.box(165, 211, 480, 54, "client 创建客户端", "传入 ready_app，再 yield client", role="mint")
run_test = diagram.box(165, 327, 480, 54, "test_health 发送请求并断言", "此时应用和客户端都已就绪", role="key")
client_close = diagram.box(165, 441, 480, 54, "client 关闭客户端", "结束客户端的 async with", role="mint")
app_close = diagram.box(165, 526, 480, 54, "ready_app 关闭应用", "退出 lifespan，释放仓储", role="lav")

diagram.edge(app_open, client_open, src="B", dst="T")
diagram.edge(client_open, run_test, src="B", dst="T")
diagram.edge(run_test, client_close, src="B", dst="T", dashed=True)
diagram.edge(client_close, app_close, src="B", dst="T", dashed=True)
diagram.legend(
    35,
    630,
    [("edge", "准备和执行"), ("edge-dashed", "按相反顺序释放资源")],
)
diagram.footer(35, 664, "读图：测试断言失败时，已经就绪的夹具仍按这个顺序收尾。")

source = Path(__file__).with_suffix(".drawio")
diagram.save(str(source))
diagram.export(str(source), str(source.with_suffix(".png")), scale=diagram.scale_for(4000))
