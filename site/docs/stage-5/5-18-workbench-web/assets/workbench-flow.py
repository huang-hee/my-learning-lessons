"""工作台的指令与事件读取路径。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=19, sub_size=16, edge_label_size=16)
name = Path(__file__).with_name("workbench-flow")
diagram = Diagram("工作台的指令与事件", "实时执行可以追加记录，回放按序号读记录", scheme="macaron")

app = diagram.box(70, 122, 240, 82, "工作台页面", "会话、时间线、报告与来源", role="lav")
live = diagram.box(70, 308, 240, 82, "RunEngine", "按会话保存当前任务", role="key")
log = diagram.box(70, 500, 240, 82, "任务事件记录", "run_id ＋ seq", role="mint")
project = diagram.box(440, 500, 240, 82, "project", "读取截止序号以前的事件", role="lav")
knowledge = diagram.box(440, 308, 240, 82, "Knowledge", "本地样例或 4.20 HTTP", role="mint")

diagram.edge(app, live, "提问／停止／确认", src="B", dst="T")
diagram.edge(live, log, "写入事件", src="B", dst="T")
diagram.edge(log, project, "读取前缀", src="R", dst="L")
diagram.edge(live, knowledge, "提问／读取版本", src="R", dst="L")
diagram.edge(project, app, "渲染同一份状态", src="R", dst="R", points=[(731, 541), (731, 163)])
diagram.footer(42, 625, "引用同时记录知识库、文档、版本和码点区间。")
diagram.save(str(name.with_suffix(".drawio")))
diagram.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=diagram.scale_for(4000))
