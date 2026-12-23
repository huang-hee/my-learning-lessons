"""生成制度查找性能分析流程图。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=26, subtitle_size=17, node_size=20, sub_size=17, edge_label_size=16)

diagram = Diagram("制度查找怎样验证提速", "先锁住结果，再定位，最后用同一批查询比较", scheme="macaron")

x, width, height = 45, 304, 64
baseline = diagram.box(x, 105, width, height, "锁住结果", "单测固定金额，属性检查对照多组输入")
profile = diagram.box(x, 196, width, height, "定位瓶颈", "采样找最费时的函数，再数键比较次数")
index = diagram.box(x, 287, width, height, "建立可复用索引", "排序一次，每个查询用二分定位")
check = diagram.box(x, 378, width, 98, "金额都相同？", role="apricot", shape="diamond")
fix = diagram.box(380, 395, 190, height, "修正查询", "重放失败样本")
repeat = diagram.box(x, 512, width, height, "重新跑基准", "同一输入，重复测量并报告波动", role="key")

diagram.edge(baseline, profile, src="B", dst="T")
diagram.edge(profile, index, src="B", dst="T")
diagram.edge(index, check, src="B", dst="T")
diagram.edge(check, repeat, "是", src="B", dst="T")
diagram.edge(check, fix, "否", src="R", dst="L")
diagram.edge(fix, index, src="T", dst="R", points=[(475, 319)])

name = Path(__file__).with_suffix("")
diagram.save(str(name.with_suffix(".drawio")))
diagram.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=diagram.scale_for(4000))
