"""配图：一次提问里，模型、工具目录和 MCP 服务之间的往来。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=15, sub_size=13)
file = Path(__file__).resolve().with_suffix("")
d = Diagram("模型怎样用上 MCP 的工具", "模型只认别名，服务只认原名，目录在中间换", scheme="macaron")
s = d.seq(
    [
        ("model", "模型", "决定用哪个工具", "mint"),
        ("host", "Agent 循环", "保存消息历史", "peach"),
        ("registry", "工具目录", "别名对应连接和原名", "lav"),
        ("server", "差旅服务", "独立的进程", "apricot"),
    ],
    x0=44,
    y0=112,
    gap=200,
    head_w=144,
)
s.msg("host", "registry", "取工具定义", number=False)
s.msg("registry", "host", "tools", kind="ret", number=False)
s.msg("host", "model", "问题 + tools", number=False)
s.msg("model", "host", "调用 travel__lookup", kind="ret", number=False)
s.space(10)
s.msg("host", "registry", "call(别名, 参数)", number=False)
s.msg("registry", "server", "tools/call lookup", number=False)
s.msg("server", "registry", "国内差旅报销", kind="ret", number=False)
s.msg("registry", "host", "调用结果", kind="ret", number=False)
s.space(10)
s.msg("host", "model", "加上 tool 消息再问", number=False)
s.msg("model", "host", "回答，没有新的调用", kind="ret", number=False)
bottom = s.finish(tail=0)
d.legend(44, bottom + 12, [("edge", "请求"), ("edge-dashed", "应答")])
d.save(str(file.with_suffix(".drawio")))
d.export(str(file.with_suffix(".drawio")), str(file.with_suffix(".png")), scale=d.scale_for(4000))
