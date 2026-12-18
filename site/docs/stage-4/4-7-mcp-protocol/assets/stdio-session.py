"""MCP 客户端与本地 stdio 服务之间的一次会话。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=15, sub_size=13)

base = Path(__file__).with_suffix("")
diagram = Diagram("一次 stdio 会话", "客户端启动服务进程，两端沿着管道交换消息", scheme="macaron")
sequence = diagram.seq(
    [
        ("client", "MCP 客户端", "写 stdin · 读 stdout", "peach"),
        ("server", "MCP 服务", "读 stdin · 写 stdout", "lav"),
    ],
    x0=44,
    y0=112,
    gap=290,
    head_w=135,
)
sequence.msg("client", "server", "initialize · 提议版本与客户端能力", number=False)
sequence.msg("server", "client", "同一 id · 选定版本与服务端能力", kind="ret", number=False)
sequence.msg("client", "server", "notifications/initialized · 无 id", kind="async", number=False)
sequence.space(12)
sequence.msg("client", "server", "tools/list · 新请求 id", number=False)
sequence.msg("server", "client", "同一 id · result.tools", kind="ret", number=False)
sequence.space(12)
sequence.msg("client", "server", "关闭 stdin · 服务端读到 EOF", kind="async", number=False)
sequence.note("client", "server", "服务进程退出，客户端回收进程", width=290)
bottom = sequence.finish(tail=0)
diagram.legend(44, bottom + 12, [("edge", "客户端发起"), ("edge-dashed", "服务端应答")])
diagram.footer(44, bottom + 44, "沿时间从上往下读。只有带 id 的请求有协议应答。", w=429)
diagram.save(str(base.with_suffix(".drawio")))
diagram.export(
    str(base.with_suffix(".drawio")), str(base.with_suffix(".png")), scale=diagram.scale_for(4000)
)
