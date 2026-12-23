"""配图：文字从哪里进来、能到哪里去，程序在哪三处拦截。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=19, sub_size=16, title_size=26, subtitle_size=16, foot_size=16)
d = Diagram("三道检查都在模型外面", "上面是文字的来源，下面是能造成后果的地方", scheme="macaron")
rules = d.box(40, 112, 290, 76, "你给的指令", "系统提示、用户的话", role="lav")
data = d.box(355, 112, 290, 76, "外部资料", "文档、网页、工具说明、报错", role="ext")
model = d.box(155, 238, 375, 76, "模型", "读到的都是文字，没法可靠分清来源", role="lav")
d.edge(rules, model, src="B", dst=(0.2, 0), points=[(185, 213), (230, 213)])
d.edge(data, model, src="B", dst=(0.8, 0), points=[(500, 213), (455, 213)])

d.band(20, 356, 645, 262, "程序", None, label_w=30)
permit = d.box(60, 384, 430, 76, "① 许可　check_permit", "这次任务能用的工具，参数的范围", role="key")
approve = d.box(212, 516, 135, 78, "② 确认", "approve", role="peach")
fetch = d.box(359, 516, 135, 78, "③ 出口", "allowed_url", role="peach")
render = d.box(506, 516, 143, 78, "③ 出口", "render_answer", role="peach")
d.edge(model, permit, src=(0.32, 1), dst="T", label="工具调用")
d.edge(model, render, src=(0.9, 1), dst="T", points=[(492.5, 336), (577.5, 336)], label="回答")

docs = d.box(60, 664, 140, 76, "文档库", "只查本公司", role="mint")
board = d.box(212, 664, 135, 76, "公告板", "所有人可见", role="mint")
site = d.box(359, 664, 135, 76, "外部网站", "收到网址", role="mint")
page = d.box(506, 664, 143, 76, "用户的页面", "自动加载图片", role="mint")
d.edge(permit, docs, src=(70 / 430, 1), dst="T")
d.edge(permit, approve, src=(219.5 / 430, 1), dst="T")
d.edge(permit, fetch, src=(366.5 / 430, 1), dst="T")
d.edge(approve, board, src="B", dst="T")
d.edge(fetch, site, src="B", dst="T")
d.edge(render, page, src="B", dst="T")
d.footer(40, 760, "模型只能提出要求，能不能做由这三处决定。", w=620)
OUT = Path(__file__).with_suffix("")
d.save(str(OUT.with_suffix(".drawio")))
d.export(str(OUT.with_suffix(".drawio")), str(OUT.with_suffix(".png")), scale=d.scale_for(4000))
