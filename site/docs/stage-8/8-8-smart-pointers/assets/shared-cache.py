"""对比制度缓存的两种共享方式。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=25, sub_size=20, edge_label_size=17)

diagram = Diagram(
    "两个调用者，共用一张制度表",
    "共享句柄负责所有权，借用守卫和锁守卫负责访问",
    scheme="macaron",
)

diagram.group(38, 122, 620, 320, "同一线程 · LocalCache", label_size=22)
form = diagram.box(84, 174, 240, 74, "表单", "持有一个 Rc 句柄", role="lav")
sidebar = diagram.box(372, 174, 240, 74, "侧栏", "持有克隆的 Rc 句柄", role="lav")
local = diagram.box(84, 313, 528, 88, "同一份 RefCell 缓存表", "借用守卫存续期间遵守独占写入规则", role="key")
diagram.edge(form, local, src="B", dst=(120 / 528, 0))
diagram.edge(sidebar, local, src="B", dst=(408 / 528, 0))

diagram.group(38, 477, 620, 320, "跨线程 · ThreadCache", label_size=22)
worker_a = diagram.box(84, 529, 240, 74, "工作线程 A", "持有一个 Arc 句柄", role="lav")
worker_b = diagram.box(372, 529, 240, 74, "工作线程 B", "持有克隆的 Arc 句柄", role="lav")
shared = diagram.box(84, 668, 528, 88, "同一份 Mutex 缓存表", "持锁期间检查条目，缺失时加载并写入", role="key")
diagram.edge(worker_a, shared, src="B", dst=(120 / 528, 0))
diagram.edge(worker_b, shared, src="B", dst=(408 / 528, 0))

diagram.footer(38, 829, "读图：每组两支箭头都指向同一张表。", w=620)
target = Path(__file__).with_suffix(".drawio")
diagram.save(str(target))
diagram.export(str(target), str(target.with_suffix(".png")), scale=diagram.scale_for(4100))
