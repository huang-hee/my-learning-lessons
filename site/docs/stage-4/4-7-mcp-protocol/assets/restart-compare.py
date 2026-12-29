"""服务进程重启之后接着调用：旧协议要重新握手，新协议不用。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=15, sub_size=13)

base = Path(__file__).with_suffix("")
diagram = Diagram("进程重启之后接着调用", "差别在于服务要不要记住前面的消息", scheme="macaron")
sequence = diagram.seq(
    [
        ("first", "第一个进程", None, "lav"),
        ("client", "MCP 客户端", None, "peach"),
        ("second", "重启后的进程", None, "lav"),
    ],
    x0=44,
    y0=112,
    gap=220,
    head_w=130,
    head_h=46,
)
sequence.note("first", "second", "2025-11-25：握手结果记在进程里", width=540)
sequence.msg("client", "first", "initialize", number=False)
sequence.msg("first", "client", "选定版本和能力", kind="ret", number=False)
sequence.msg("client", "first", "tools/call", number=False)
sequence.msg("first", "client", "结果", kind="ret", number=False)
sequence.msg("client", "second", "tools/call", number=False)
sequence.msg("second", "client", "error · 还没有初始化", kind="ret", number=False)
sequence.space(16)
sequence.note("first", "second", "2026-07-28：每条请求自带版本和能力", width=540)
sequence.msg("client", "first", "tools/call · _meta", number=False)
sequence.msg("first", "client", "结果", kind="ret", number=False)
sequence.msg("client", "second", "tools/call · _meta", number=False)
sequence.msg("second", "client", "结果", kind="ret", number=False)
bottom = sequence.finish(tail=0)
diagram.legend(44, bottom + 12, [("edge", "客户端发起"), ("edge-dashed", "服务应答")])
diagram.save(str(base.with_suffix(".drawio")))
diagram.export(
    str(base.with_suffix(".drawio")), str(base.with_suffix(".png")), scale=diagram.scale_for(4000)
)
