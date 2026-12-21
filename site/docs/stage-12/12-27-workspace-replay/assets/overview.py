"""切区后的请求竞态与历史回放。将 diagram-kit 的 scripts 目录加入 PYTHONPATH 后运行。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=34, subtitle_size=23, node_size=26, sub_size=22, edge_width=2)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "切换工作区后页面显示什么？",
    "从上往下读：A 先发请求，却在 B 之后收到结果",
    scheme="macaron",
)

diagram.group(40, 120, 250, 784)
diagram.group(310, 120, 250, 784)
diagram.box(60, 140, 210, 94, "工作区 A", "晴川商旅\n运营中心", role="lav")
diagram.box(330, 140, 210, 94, "工作区 B", "海岬商贸\n运营中心", role="mint")

request_a = diagram.box(60, 250, 210, 102, "1  请求 A", "订阅 A 的运行事件", role="lav")
switch = diagram.box(
    60, 398, 480, 108, "2  切换到 B",
    "清空旧详情，结束 A 的订阅\n发出 B 的列表请求并订阅运行", role="key",
)
result_b = diagram.box(
    330, 552, 210, 128, "3  B 先返回",
    "工作区和请求均匹配\n更新 B 的画面", role="ok",
)
diagram.box(
    60, 732, 210, 130, "4  A 迟到",
    "工作区或请求已失效\n忽略旧响应和事件", role="bad",
)
diagram.edge(request_a, switch, src="B", dst=(105 / 480, 0))
diagram.edge(switch, result_b, src=(375 / 480, 1), dst="T")

diagram.box(
    40, 934, 520, 128, "切回 A 后回放历史运行",
    "项目当前生效的是 v2\n运行仍显示记录中保存的 v1 快照", role="note",
)

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4200),
)
