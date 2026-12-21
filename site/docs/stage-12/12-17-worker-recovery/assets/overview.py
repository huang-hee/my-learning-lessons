"""Worker 的取消、重试与死信。将 diagram-kit 的 scripts 目录加入 PYTHONPATH 后运行。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=30, subtitle_size=21, node_size=24, sub_size=21, edge_label_size=20)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "一次尝试的结果决定是否再跑",
    "本次尝试结束后释放并发名额。",
    scheme="macaron",
)

ready = diagram.box(130, 120, 300, 72, "执行已排队", "等待 worker 领取", shape="pill")
claim = diagram.box(130, 250, 300, 72, "取得并发名额")
run = diagram.box(130, 380, 300, 72, "执行一次 attempt", "用 context 限定执行时间")
ok = diagram.box(40, 550, 150, 80, "完成", "succeeded", shape="pill")
cancel = diagram.box(370, 550, 150, 80, "已取消", "cancelled", shape="pill")
budget = diagram.box(190, 680, 180, 100, "还有次数？", role="apricot", shape="diamond")
wait = diagram.box(420, 680, 140, 100, "等待重试", "不占名额\n可取消")
dead = diagram.box(130, 850, 300, 80, "进入死信", "dead_letter", role="bad", shape="pill")
restart = diagram.box(130, 995, 300, 100, "新执行入队", "新 executionId · 第 1 次尝试\n保留旧执行历史")

diagram.edge(ready, claim, src="B", dst="T")
diagram.edge(claim, run, src="B", dst="T")
diagram.edge(run, ok, "成功", src="L", dst="T", points=[(115, 416)], label_offset=0.40)
diagram.edge(run, cancel, "收到取消", src="R", dst="T", points=[(445, 416)], label_offset=0.40)
diagram.edge(run, budget, "失败或超时", src="B", dst="T")
diagram.edge(budget, wait, "有", src="R", dst="L")
diagram.edge(wait, claim, "退避到期", src="R", dst="R", points=[(590, 730), (590, 286)], label_offset=-0.48)
diagram.edge(budget, dead, "无", src="B", dst="T")
diagram.edge(dead, restart, "人工重试", src="B", dst="T")

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4200),
)
