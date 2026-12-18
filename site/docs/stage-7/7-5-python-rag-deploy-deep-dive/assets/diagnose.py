"""一次差旅核对中，四段各留下什么证据。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=24, sub_size=18, edge_label_size=16)
diagram = Diagram("从一条请求定位故障", "沿同一个请求 ID，找出第一处与预期不符的证据", scheme="macaron")
diagram.group(30, 122, 640, 565, "差旅核对 · 请求路径")
rows = [
    ("入口代理", "连接状态、首段和结束时间", "peach"),
    ("Python 服务", "事件循环延迟、等待队列、任务超时", "lav"),
    ("检索候选", "授权范围、命中片段、排名及生效版本", "key"),
    ("引用回读", "库、文档、版本、区间、原文", "lav"),
]
prior = None
for offset, (title, subtitle, role) in enumerate(rows):
    item = diagram.box(86, 182 + 120 * offset, 530, 80, title, subtitle, role=role)
    if prior is not None:
        diagram.edge(prior, item, src="B", dst="T")
    prior = item
diagram.sticky(
    30, 718, 640, 95, "修复后重放原请求：重查第一处失败，也重查用户看到的金额、状态和引用。",
    role="note", size=17,
)
diagram.footer(30, 842, "先定位出现差异的那一段，再选缓解与验证方法。")
target = Path(__file__).with_suffix(".drawio")
diagram.save(str(target))
diagram.export(str(target), str(target.with_suffix(".png")), scale=diagram.scale_for(4100))
