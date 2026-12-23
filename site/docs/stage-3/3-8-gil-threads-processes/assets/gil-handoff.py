"""同一个启用 GIL 的 CPython 解释器里，两个线程怎样轮流执行。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=20, sub_size=15, band_size=18, edge_label_size=15)
name = Path(__file__).with_suffix("")
d = Diagram(
    "I/O 等待给另一个线程腾出 GIL",
    "同一个启用 GIL 的 CPython 解释器，时间从左到右",
    scheme="macaron",
)

d.band(30, 130, 850, 120, "线程 A", "抓取任务", label_w=120)
d.band(30, 278, 850, 120, "线程 B", "词频统计", label_w=120)
a_start = d.box(170, 158, 174, 64, "发出请求", "持有 GIL", role="key")
a_wait = d.box(422, 158, 174, 64, "等网络响应", "释放 GIL", role="apricot")
a_finish = d.box(686, 158, 174, 64, "处理响应", "重新持有 GIL", role="key")
b_wait = d.box(170, 306, 174, 64, "等执行机会", "没有 GIL", role="lav")
b_run = d.box(422, 306, 174, 64, "执行 Python 循环", "持有 GIL", role="key")
b_finish = d.box(686, 306, 174, 64, "完成统计", "释放 GIL", role="mint")

d.edge(a_start, a_wait, src="R", dst="L")
d.edge(a_wait, a_finish, src="R", dst="L")
d.edge(b_wait, b_run, src="R", dst="L")
d.edge(b_run, b_finish, src="R", dst="L")
d.edge(a_wait, b_run, src="B", dst="T", dashed=True)
d.edge(b_finish, a_finish, src="T", dst="B", dashed=True)
d.legend(
    30,
    425,
    [
        ("key", "持有 GIL"),
        ("apricot", "等 I/O"),
        ("lav", "等调度"),
        ("mint", "完成"),
        ("edge-dashed", "GIL 交接"),
    ],
)
d.footer(30, 470, "读图：线程 A 等网络时，线程 B 可以执行 Python 循环。")

d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
