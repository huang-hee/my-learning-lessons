"""反馈如何变成一次可回退的模板试点。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=20, sub_size=16, edge_label_size=16)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "一条反馈如何改变试点模板",
    "先锁定旧版本和证据，再用同一问句验证候选版本",
    scheme="macaron",
)

diagram.band(28, 124, 748, 108, "分流", "值班人员", label_w=128)
diagram.band(28, 258, 748, 108, "修订", "模板负责人", label_w=128)
diagram.band(28, 392, 748, 108, "上线", "发布负责人", label_w=128)
w, h = 236, 68
left, right = 164, 510
feedback = diagram.box(left, 144, w, h, "记录 F-17", "模板版本、制度条款", role="lav")
triage = diagram.box(right, 144, w, h, "确认漏转人工", "生成脱敏重放样本", role="lav")
candidate = diagram.box(right, 278, w, h, "提交 agent-2", "补上「指定酒店」规则", role="key")
replay = diagram.box(left, 278, w, h, "复跑反馈与基线", "例外转人工，普通仍出草稿", role="key")
pilot = diagram.box(left, 412, w, h, "切换试点", "保留上一版入口", role="ok")
rollback = diagram.box(right, 412, w, h, "回退试点", "恢复上一可用版本", role="bad")

diagram.edge(feedback, triage, src="R", dst="L")
diagram.edge(triage, candidate, src="B", dst="T")
diagram.edge(candidate, replay, src="L", dst="R")
diagram.edge(replay, pilot, "全绿", src="B", dst="T")
diagram.edge(pilot, rollback, "触发止损", src="R", dst="L", dashed=True)

bottom = diagram.panel(28, 523, 748, "未通过回归", ["维持当前版本，按失败用例修订后再重放。"])
diagram.legend(28, bottom + 18, [("lav", "反馈"), ("key", "试验"), ("ok", "切换"), ("bad", "止损")])
diagram.footer(28, bottom + 48, "读图：从左上沿箭头向下读，虚线代表上线后的回退。")
diagram.save(str(name.with_suffix(".drawio")))
diagram.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=diagram.scale_for(4050))
