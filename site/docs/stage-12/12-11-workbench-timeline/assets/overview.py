"""主应用时间线回放。将 diagram-kit 的 scripts 目录加入 PYTHONPATH 后运行。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=30, subtitle_size=18, node_size=23, sub_size=19, edge_label_size=17)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "工作台如何恢复运行时间线",
    "工作台按连续序号应用事件，并恢复当前运行。",
    scheme="macaron",
)

initial = diagram.box(85, 115, 390, 65, "当前已应用 #1", "连续游标 = 1", shape="pill")

diagram.group(40, 235, 480, 375, "合并同一个 runId 的事件", label_size=18)
gap = diagram.box(65, 290, 430, 80, "实时通道先收到 #3 两次", "暂存一份 #3，连续游标仍是 1", role="apricot")
history = diagram.box(65, 410, 430, 65, "用 GET after=1 补洞", "历史返回 #2、#3")
merge = diagram.box(65, 515, 430, 70, "依次应用 #2、#3", "重复 #3 只应用一次，连续游标 = 3", role="key")

diagram.group(40, 635, 480, 260)
replay = diagram.box(85, 660, 390, 70, "按 #1 → #2 → #3 回放")
message = diagram.box(60, 790, 200, 85, "消息与引用", "更新内容", role="mint")
status = diagram.box(300, 790, 200, 85, "审批与终态", "更新操作与结果", role="mint")

diagram.edge(initial, gap, src="B", dst="T")
diagram.edge(gap, history, src="B", dst="T")
diagram.edge(history, merge, src="B", dst="T")
diagram.edge(merge, replay, src="B", dst="T")
diagram.edge(replay, message, src="BL", dst="T", points=[(182.5, 760), (160, 760)])
diagram.edge(replay, status, src="BR", dst="T", points=[(377.5, 760), (400, 760)])

diagram.box(40, 915, 480, 85, "切换运行后", "旧运行的迟到响应不得写入当前运行。", role="note")

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
