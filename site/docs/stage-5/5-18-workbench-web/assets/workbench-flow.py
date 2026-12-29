"""工作台的状态从哪来、存到哪去。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=19, sub_size=16, edge_label_size=16)
name = Path(__file__).with_name("workbench-flow")
d = Diagram("一份事件记录，管住整个页面", "实时、回放、刷新后恢复，都从记录重新算", scheme="macaron")

knowledge = d.box(40, 118, 250, 90, "Knowledge", "课内数据或 4.20 服务", role="ext")
engine = d.box(400, 118, 250, 90, "RunEngine", "每个会话的全部任务", role="key")
store = d.box(40, 296, 250, 90, "run-store", "存进浏览器，打开时还回来", role="mint")
log = d.box(400, 296, 250, 90, "事件记录", "run_id、seq，附引用原文", role="mint")
place = d.box(40, 474, 250, 90, "地址栏", "会话、哪一次、第几步", role="apricot")
project = d.box(400, 474, 250, 90, "project", "截到第几步，页面显示什么", role="lav")
page = d.box(760, 296, 250, 90, "页面", "流程、答复、确认、时间线", role="lav")

d.edge(engine, knowledge, "提问", src="L", dst="R")
d.edge(engine, log, "追加", src="B", dst="T")
d.edge(log, store, "变了就存", src="L", dst="R")
d.edge(log, project, "全部事件", src="B", dst="T")
d.edge(place, project, "截止序号", src="R", dst="L")
d.edge(project, page, "视图", src="R", dst="B", points=[(885, 519)])
d.edge(page, engine, "提问、停止、批准", src="T", dst="R", points=[(885, 163)])
d.footer(40, 600, "读图：页面自己不保存「进行到哪了」，只保存还没提交的草稿。")
d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
