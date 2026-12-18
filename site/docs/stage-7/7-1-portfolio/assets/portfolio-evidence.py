"""配图：一页项目说明如何通过两条演示路线指向同一组证据。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=20, sub_size=17, edge_label_size=16)

name = Path(__file__).resolve().with_suffix("")
d = Diagram("项目说明如何被复核", "从住宿核对的主张，走到同一组课堂证据", scheme="macaron")
claim = d.box(40, 100, 230, 80, "一页项目说明", "回答可按引用回读", role="key")
ready = d.box(40, 240, 230, 100, "能启动课堂服务？", role="lav", shape="diamond")
live = d.box(360, 250, 240, 80, "重新发 HTTP 请求", "核对本次返回", role="mint")
recorded = d.box(360, 420, 240, 80, "回看录制响应", "核对已有记录", role="mint")
proof = d.box(360, 580, 240, 80, "对齐回答与原文", "库、文档、版本、区间", role="key")

d.edge(claim, ready, src="B", dst="T")
d.edge(ready, live, "能", src="R", dst="L")
d.edge(ready, recorded, "不能", src="B", dst="L", points=[(155, 460)])
d.edge(live, proof, src="R", dst="R", points=[(665, 290), (665, 620)])
d.edge(recorded, proof, src="B", dst="T")

bottom = d.panel(
    40, 700, 625, "演示时标明数据来源",
    [
        "实时路线展示本机课堂服务的响应。",
        "回看路线展示同一组已录制响应。",
    ],
)
d.legend(40, bottom + 22, [("key", "主张与核对"), ("mint", "取证路线"), ("edge", "操作顺序")])
d.footer(40, bottom + 52, "读图：先看主张，再按现场条件选路线。")

drawio = str(name.with_suffix(".drawio"))
png = str(name.with_suffix(".png"))
d.save(drawio)
d.export(drawio, png, scale=d.scale_for(4000))
