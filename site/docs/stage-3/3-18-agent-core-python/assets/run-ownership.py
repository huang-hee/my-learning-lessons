"""绘制发起请求、后台执行与 SSE 连接的时序。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=16, sub_size=14)
base = Path(__file__).with_suffix("")
diagram = Diagram(
    "一次运行的三个协程",
    "创建请求返回后，后台任务独立运行，事件流可以重新连接",
    scheme="macaron",
)
seq = diagram.seq(
    [
        ("http", "创建请求", "POST /v1/runs", "lav"),
        ("run", "后台任务", "ActiveRuns 持有", "mint"),
        ("sse", "订阅请求", "GET …/events", "peach"),
    ],
    x0=50,
    y0=119,
    gap=214,
    head_w=197,
)
seq.self_msg("http", "提交 queued 快照和用户消息", maxw=180)
seq.msg("http", "run", "登记 asyncio.Task", kind="async")
seq.note("http", "http", "HTTP 201，创建请求结束", width=220)
seq.self_msg("run", "等待模型片段，提交事件", maxw=180)
seq.msg("run", "sse", "发布到 EventBus", kind="async")
seq.self_msg("sse", "断开，释放订阅", maxw=120)
seq.self_msg("run", "继续执行，提交终态", maxw=150)
seq.self_msg("sse", "重连后从 SQLite 补发，\n读到终态后结束", maxw=145)
bottom = seq.finish()
diagram.footer(46, bottom + 16, "从上往下读。一次订阅的结束只清理自己的连接。")
diagram.save(str(base.with_suffix(".drawio")))
diagram.export(
    str(base.with_suffix(".drawio")),
    str(base.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
