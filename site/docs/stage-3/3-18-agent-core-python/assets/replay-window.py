"""绘制补发和实时之间的窗口：先补发再订阅会丢事件，先订阅再补发不会。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=16, sub_size=14)
base = Path(__file__).with_suffix("")
diagram = Diagram(
    "事件 4 落在哪一段空当里",
    "同一个写入时刻，订阅的先后决定它能不能送到",
    scheme="macaron",
)
seq = diagram.seq(
    [
        ("sse", "事件流连接", "event_stream", "peach"),
        ("db", "SQLite", "events 表", "lav"),
        ("run", "后台任务", "写库，提交后发布", "mint"),
    ],
    x0=60,
    y0=119,
    gap=240,
    head_w=197,
)
seq.frag("错误：先补发，再订阅", "", "sse", "run", pad=90)
seq.msg("sse", "db", "查 seq > 3：没有更多了")
seq.msg("run", "db", "写入事件 4 并提交")
seq.note("run", "run", "发布：没有订阅者", width=170)
seq.self_msg("sse", "这时才订阅", maxw=120)
seq.note("sse", "db", "事件 4 只在库里，这条连接一直等不到它", kind="peach", width=330)
seq.end()
seq.frag("正确：先订阅，再补发", "", "sse", "run", pad=90)
seq.self_msg("sse", "订阅", maxw=120)
seq.msg("sse", "db", "查 seq > 3：没有更多了")
seq.msg("run", "db", "写入事件 4 并提交")
seq.msg("run", "sse", "发布：放进这条连接的队列", kind="async")
seq.self_msg("sse", "取出事件 4，发送", maxw=150)
seq.end()
bottom = seq.finish()
# 这句话压在 SQLite 的生命线上，垫一层底色
diagram.cells = [
    cell.replace("text;html=1;", "text;html=1;labelBackgroundColor=#FFFFFF;")
    if "放进这条连接的队列" in cell
    else cell
    for cell in diagram.cells
]
diagram.footer(46, bottom + 16, "补发查到、队列里又有的事件，按序号去掉重复。")
diagram.save(str(base.with_suffix(".drawio")))
diagram.export(
    str(base.with_suffix(".drawio")),
    str(base.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
