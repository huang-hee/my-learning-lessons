"""配图：差旅核对从 POC 走向限定试点的决策路径。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=18, sub_size=15, edge_label_size=15)
name = Path(__file__).with_suffix("")
diagram = Diagram("从 POC 到限定 MVP 试点", "观察一轮样本，按顺序判断下一步", scheme="macaron")

source = diagram.box(35, 111, 265, 58, "收集并复核样本", "提前冻结范围与验收口径", role="peach", shape="pill")
critical = diagram.box(35, 210, 265, 86, "严重事件？", role="apricot", shape="diamond")
coverage = diagram.box(35, 342, 265, 98, "证据齐备？", "已收窗且覆盖足够", role="apricot", shape="diamond")
quality = diagram.box(35, 485, 265, 98, "质量达标？", "草稿比例和人工交接", role="apricot", shape="diamond")
pilot = diagram.box(35, 626, 265, 68, "申请限定试点", "负责人签字后开入口", role="key")
stop = diagram.box(428, 220, 256, 66, "暂停", "关入口，恢复人工流程", role="bad")
hold = diagram.box(428, 358, 256, 66, "保留 POC", "按计划继续收集或补证", role="lav")
iterate = diagram.box(428, 501, 256, 66, "修正后重测", "锁定新版本和观察窗口", role="lav")
diagram.edge(source, critical, src="B", dst="T")
diagram.edge(critical, stop, "有", src="R", dst="L")
diagram.edge(critical, coverage, "无", src="B", dst="T")
diagram.edge(coverage, hold, "不足", src="R", dst="L")
diagram.edge(coverage, quality, "齐备", src="B", dst="T")
diagram.edge(quality, iterate, "未达标", src="R", dst="L")
diagram.edge(quality, pilot, "达标", src="B", dst="T")

bottom = diagram.panel(35, 722, 649, "严重事件立即处置", ["即使事件来自分母之外的请求，也要交给值班人。"])
diagram.legend(35, bottom + 14, [("apricot", "判断"), ("bad", "暂停"), ("key", "可升阶")])
diagram.footer(35, bottom + 44, "读图：从左上向下，条件落入右侧分支时执行对应动作。")
drawio = diagram.save(str(name.with_suffix(".drawio")))
diagram.export(drawio, str(name.with_suffix(".png")), scale=diagram.scale_for(4000))
