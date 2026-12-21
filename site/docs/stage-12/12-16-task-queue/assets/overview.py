"""队列防重与领取租约。将 diagram-kit 的 scripts 目录加入 PYTHONPATH 后运行。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=30, subtitle_size=21, node_size=24, sub_size=21, edge_label_size=20)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "租约过期后谁能完成任务",
    "任务 ID 一直相同，每次领取的尝试号不同。",
    scheme="macaron",
)

submit = diagram.box(40, 120, 300, 80, "任务 A 入队", "同键同参数复用任务 A", shape="pill")
claim_a = diagram.box(40, 250, 300, 80, "worker A 领取", "第 1 次尝试 · 10:01 到期")
requeue = diagram.box(40, 400, 300, 80, "任务 A 回到队列", "A 的租约到期")
claim_b = diagram.box(40, 530, 300, 80, "worker B 领取", "第 2 次尝试 · 取得新租约", role="key")
complete = diagram.box(40, 660, 300, 80, "任务 A 完成", "B 持有效租约提交", shape="pill")
late = diagram.box(380, 530, 170, 80, "A 迟到提交", "第 1 次尝试")
reject = diagram.box(380, 660, 170, 80, "拒绝旧结果", "保留第 2 次尝试", role="bad", shape="pill")

diagram.edge(submit, claim_a, src="B", dst="T")
diagram.edge(claim_a, requeue, src="B", dst="T")
diagram.edge(requeue, claim_b, src="B", dst="T")
diagram.edge(claim_b, complete, src="B", dst="T")
diagram.edge(claim_a, late, src="R", dst="T", points=[(465, 290)])
diagram.edge(late, reject, src="B", dst="T")

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4200),
)
