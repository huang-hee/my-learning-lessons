"""笔记计划与工具审批。将 diagram-kit 的 scripts 目录加入 PYTHONPATH 后运行。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=30, subtitle_size=19, node_size=24, sub_size=20, edge_label_size=18)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "笔记计划何时真正写入",
    "提交审批后，当前计划的参数固定下来。",
    scheme="macaron",
)

answer = diagram.box(85, 120, 410, 70, "取得带引用回答", "以引用内容生成笔记草稿", role="peach", shape="pill")
plan = diagram.box(85, 245, 410, 78, "编辑标题并校验计划", "save_note · title / content")
waiting = diagram.box(85, 380, 410, 78, "等待审批", "保存本次参数快照", role="apricot")
write = diagram.box(45, 545, 220, 85, "写入一次", "使用已批准的参数", role="ok", shape="pill")
stop = diagram.box(315, 545, 220, 85, "结束审批", "写入 0 次", role="bad", shape="pill")

diagram.edge(answer, plan, src="B", dst="T")
diagram.edge(plan, waiting, "提交计划", src="B", dst="T")
diagram.edge(waiting, write, "批准", src="BL", dst="T", points=[(187.5, 500), (155, 500)], label_offset=0.62)
diagram.edge(waiting, stop, "拒绝或取消", src="BR", dst="T", points=[(392.5, 500), (425, 500)], label_offset=0.62)

diagram.box(45, 680, 490, 82, "提交后还要改标题？", "取消旧调用，再用新计划重新审批。", role="note")

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4200),
)
