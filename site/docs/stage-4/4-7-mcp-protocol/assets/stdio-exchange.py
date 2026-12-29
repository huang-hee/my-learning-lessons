"""一次 stdio 连接里的收发：先问支持什么，再调用，最后关闭输入。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=15, sub_size=13)

base = Path(__file__).with_suffix("")
diagram = Diagram("一次 stdio 连接", "每个请求自带 _meta，服务看完这一条就能回答", scheme="macaron")
sequence = diagram.seq(
    [
        ("client", "MCP 客户端", "写 stdin · 读 stdout", "peach"),
        ("server", "MCP 服务", "读 stdin · 写 stdout", "lav"),
    ],
    x0=44,
    y0=112,
    gap=290,
    head_w=140,
)
sequence.msg("client", "server", "server/discover · id 1 · _meta", number=False)
sequence.msg("server", "client", "id 1 · 支持的版本和能力", kind="ret", number=False)
sequence.space(12)
sequence.msg("client", "server", "tools/list · id 2 · _meta", number=False)
sequence.msg("server", "client", "id 2 · tools，可缓存 60 秒", kind="ret", number=False)
sequence.space(12)
sequence.msg("client", "server", "tools/call · id 3 · _meta", number=False)
sequence.msg("server", "client", "id 3 · resultType: complete", kind="ret", number=False)
sequence.space(12)
sequence.msg("client", "server", "关闭 stdin · 服务读到输入结束", kind="async", number=False)
sequence.note("client", "server", "服务进程退出，客户端回收进程", width=290)
bottom = sequence.finish(tail=0)
diagram.legend(44, bottom + 12, [("edge", "客户端发起"), ("edge-dashed", "服务应答")])
diagram.footer(44, bottom + 44, "沿时间从上往下读。第一步可以省略，直接调用也行。", w=430)
diagram.save(str(base.with_suffix(".drawio")))
diagram.export(
    str(base.with_suffix(".drawio")), str(base.with_suffix(".png")), scale=diagram.scale_for(4000)
)
