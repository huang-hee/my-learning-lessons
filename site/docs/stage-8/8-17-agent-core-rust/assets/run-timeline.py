"""绘制事件落库、断线与补发的先后顺序。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=18, sub_size=15)
base = Path(__file__).with_suffix("")
diagram = Diagram(
    "事件怎么跨过一次断线",
    "后台任务继续写事件，新的订阅按最后读到的序号接上",
    scheme="macaron",
)
seq = diagram.seq(
    [
        ("worker", "后台任务", "执行模型与工具", "lav"),
        ("db", "SQLite", "保存事件与序号", "mint"),
        ("sse", "SSE 请求", "读库后发给客户端", "peach"),
    ],
    x0=54,
    y0=119,
    gap=221,
    head_w=193,
)
seq.msg("worker", "db", "提交事件 2")
seq.msg("db", "sse", "读出事件 2", kind="ret")
seq.note("sse", "sse", "旧连接断开", width=143)
seq.msg("worker", "db", "提交事件 3")
seq.msg("worker", "db", "提交终态 4")
seq.msg("sse", "db", "新连接从 2 之后查")
seq.msg("db", "sse", "返回事件 3、4", kind="ret")
seq.note("sse", "sse", "发出终态后关闭", width=150)
bottom = seq.finish()
diagram.legend(46, bottom + 10, [("edge", "提交或查询"), ("edge-dashed", "返回事件")])
diagram.footer(46, bottom + 48, "读图：从上往下看，同一任务的序号跨连接延续。")
diagram.save(str(base.with_suffix(".drawio")))
diagram.export(
    str(base.with_suffix(".drawio")),
    str(base.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
