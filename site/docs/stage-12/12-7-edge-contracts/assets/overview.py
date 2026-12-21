"""SSE 时序图。将 diagram-kit 的 scripts 目录加入 PYTHONPATH 后运行。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=18, sub_size=15)
name = Path(__file__).with_suffix("")
diagram = Diagram("一条响应逐段送达", "客户端用空行识别完整事件", scheme="macaron")
sequence = diagram.seq(
    [
        ("client", "HTTP 客户端", "保持连接并持续读取", "lav"),
        ("service", "axum", "Sse 持有接收端", "key"),
        ("source", "模拟来源", "逐段发送制度文本", "mint"),
    ],
    x0=36,
    y0=124,
    gap=230,
    head_w=192,
)
sequence.msg("client", "service", "GET 事件地址")
sequence.msg("service", "client", "200 与 run.started", kind="ret")
sequence.msg("source", "service", "第一段文字")
sequence.msg("service", "client", "message.delta", kind="ret")
sequence.msg("source", "service", "第二段文字")
sequence.msg("service", "client", "message.delta", kind="ret")
sequence.msg("source", "service", "发送端关闭")
sequence.msg("service", "client", "message.completed", kind="ret")
sequence.msg("service", "client", "run.completed 后结束", kind="ret")
bottom = sequence.finish()

diagram.legend(
    36,
    bottom + 24,
    [("edge", "请求或投递文字"), ("edge-dashed", "同一条 HTTP 响应")],
)
diagram.footer(36, bottom + 60, "读图方向从上到下。后续文字仍在生成时，客户端已经能读到第一段。")
diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
