"""将健康检查、分组证据、止血与复查放在一条排障路径上。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=26, node_size=17, sub_size=15, edge_label_size=14)

d = Diagram("用同一组探针排障", "按样本找影响范围，再用同样的请求验证止血效果", scheme="macaron")

baseline = d.box(177, 102, 310, 58, "复现并保留样本", "差旅稳定版 · 差旅灰度 · 财务对照", role="key")
split = d.box(177, 196, 310, 58, "按样本看日志和指标", "日志用请求 ID 对齐 HTTP 响应", role="lav")
d.edge(baseline, split, src="B", dst="T")

rows = [
    (27, "只在灰度出现 500", "灰度缺少模板", "回退灰度流量", "同一探针改走稳定版"),
    (245, "差旅两组都 504", "生成依赖超时", "差旅转人工", "保留新鲜的制度证据"),
    (463, "两组 200 但证据旧", "源文档已有新版本", "刷新差旅缓存", "从源文档重新读入"),
]

for x, title, clue, action, detail in rows:
    failure = d.box(x, 305, 174, 64, title, clue, role="peach")
    handle = d.box(x, 412, 174, 64, action, detail, role="key")
    center = x + 87
    if x == 245:
        d.edge(split, failure, src="B", dst="T")
    elif x == 27:
        d.edge(split, failure, src="L", dst="T", points=[(center, 225)])
    else:
        d.edge(split, failure, src="R", dst="T", points=[(center, 225)])
    d.edge(failure, handle, src="B", dst="T")

d.sticky(27, 514, 610, 74, "操作后重跑三组：检查状态码、引用版本与金额、人工状态。财务样本仍需通过。", role="note", size=16)
d.legend(27, 620, [("peach", "故障证据"), ("key", "操作"), ("note", "复查")])
d.footer(27, 652, "读图：证据不足时先补探针。健康接口的 200 只说明进程有响应。")

output = Path(__file__).with_suffix("")
d.save(str(output.with_suffix(".drawio")))
d.export(str(output.with_suffix(".drawio")), str(output.with_suffix(".png")), scale=d.scale_for(4200))
