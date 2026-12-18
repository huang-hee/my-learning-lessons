"""差旅笔记审批中，本地编辑权和 Agent 执行状态的关系。"""

from pathlib import Path

from drawio_kit import Diagram, TOKENS

TOKENS.update(node_size=20, sub_size=16, edge_label_size=16)

diagram = Diagram("从接管编辑到继续执行", "同一个审批键贯穿整个过程", scheme="macaron")

browser = diagram.box(40, 90, 290, 55, "工作台 · 草稿", role="lav")
agent = diagram.box(470, 90, 290, 55, "Agent · 审批与执行", role="key")

draft = diagram.box(40, 205, 290, 74, "等待审核", "展示原参数与制度引用", role="lav")
wait = diagram.box(470, 205, 290, 74, "waiting_approval", "审批事件携带调用 ID", role="key")
edit = diagram.box(40, 355, 290, 74, "审核人编辑草稿", "将每晚 500 元改为 650 元", role="lav")
review = diagram.box(40, 505, 290, 74, "审核人交还编辑权", "核对后提交决定", role="lav")
running = diagram.box(470, 505, 290, 74, "running", "决定事件携带最终参数", role="key")
finish = diagram.box(470, 655, 290, 74, "completed", "原任务继续执行后结束", role="mint")

diagram.edge(browser, draft, src="B", dst="T")
diagram.edge(agent, wait, src="B", dst="T")
diagram.edge(wait, draft, "收到事件", src="L", dst="R")
diagram.edge(draft, edit, "接管编辑", src="B", dst="T")
diagram.edge(edit, review, "交还审批", src="B", dst="T")
diagram.edge(review, running, "审批成功", src="R", dst="L")
diagram.edge(running, finish, "结果事件", src="B", dst="T")

diagram.footer(40, 765, "接管和交还只改变工作台的编辑权。新的审批决定才推动 Agent 继续。")

base = Path(__file__).with_suffix("")
diagram.save(str(base.with_suffix(".drawio")))
diagram.export(
    str(base.with_suffix(".drawio")),
    str(base.with_suffix(".png")),
    scale=diagram.scale_for(4100),
)
