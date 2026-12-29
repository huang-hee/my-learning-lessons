"""配图：令牌被拒绝时换一张令牌，操作编号不变。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=14, edge_label_size=15, panel_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "token-renewal")

d = Diagram("令牌换了一张，操作编号没有换", "推送 CONTACT-7，缓存里的令牌已经被企业撤销", scheme="macaron")

s = d.seq(
    [
        ("auth", "授权服务器", "/oauth/token", "apricot"),
        ("client", "连接器", "Java", "mint"),
        ("api", "企业接口", "/api/contacts", "ext"),
    ],
    x0=50,
    y0=100,
    gap=250,
    head_w=170,
    head_h=60,
)
s.self_msg("client", "缓存里有 token-4，没到期", maxw=180)
s.msg("client", "api", "token-4，operationId=096b")
s.msg("api", "client", "401，error=\"invalid_token\"", kind="ret")
s.note("client", "api", "请求在门口就被挡下，没有建联系人")
s.msg("client", "auth", "用应用凭据再换一张")
s.msg("auth", "client", "token-5，300 秒", kind="ret")
s.msg("client", "api", "token-5，operationId=096b")
s.msg("api", "client", "201，CRM-042", kind="ret")
bottom = s.finish()

d.footer(50, bottom + 14, "读图：两次请求只有令牌不同。第二次再被拒绝，就报告失败。", w=760)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
