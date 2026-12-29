"""配图：从没有令牌到查到报销单，三方之间的往来。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=15, sub_size=13)
file = Path(__file__).resolve().with_suffix("")
d = Diagram("令牌从哪来，谁来验", "服务自己不发令牌，只用公钥验", scheme="macaron")
s = d.seq(
    [
        ("login", "登录系统", "有私钥，签发令牌", "mint"),
        ("client", "MCP 客户端", "差旅助手", "peach"),
        ("server", "报销单服务", "只有公钥", "lav"),
    ],
    x0=44,
    y0=112,
    gap=230,
    head_w=140,
)
s.msg("client", "server", "tools/call，没带令牌", number=False)
s.msg("server", "client", "401，告诉你去哪里登录", kind="ret", number=False)
s.space(10)
s.msg("client", "login", "用户登录，说明要用哪个服务", number=False)
s.msg("login", "client", "令牌：sub、aud、scope、exp", kind="ret", number=False)
s.space(10)
s.msg("client", "server", "tools/call + 令牌", number=False)
s.note("server", "server", "验签名、签发方\n受众、过期时间\n再看 scope", width=130)
s.msg("server", "client", "按 sub 查到的报销单", kind="ret", number=False)
bottom = s.finish(tail=0)
d.legend(44, bottom + 12, [("edge", "请求"), ("edge-dashed", "应答")])
d.save(str(file.with_suffix(".drawio")))
d.export(str(file.with_suffix(".drawio")), str(file.with_suffix(".png")), scale=d.scale_for(4000))
