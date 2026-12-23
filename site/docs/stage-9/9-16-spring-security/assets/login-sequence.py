"""配图：授权码加 PKCE：每一步谁发给谁，本站的服务端在哪里检查什么。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=14, edge_label_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "login-sequence")

d = Diagram("用公司账号登录：授权码加 PKCE", "右边三个端点都属于公司的身份提供方", scheme="macaron")
s = d.seq(
    [
        ("b", "浏览器", "用户", "peach"),
        ("s", "工单台", "本站的服务端", "mint"),
        ("a", "授权端点", "/authorize", "lav"),
        ("t", "令牌端点", "/token", "lav"),
        ("j", "公钥端点", "/jwks", "lav"),
    ],
    x0=30, y0=112, gap=150, head_w=136, head_h=58,
)
s.msg("b", "s", "GET /me")
s.note("s", "s", "生成 state、nonce、code_verifier，存进会话", kind="note", width=150)
s.msg("s", "b", "302，带 state、nonce、challenge", kind="ret")
s.msg("b", "a", "打开公司的登录页，登录")
s.msg("a", "b", "302 回本站，带 code、state", kind="ret")
s.msg("b", "s", "GET 回调地址")
s.note("s", "s", "state 和会话里的一样？", kind="note", width=150)
s.msg("s", "t", "code、code_verifier、客户端密钥")
s.note("t", "t", "SHA-256(verifier) 和 challenge 一样？", kind="note", width=150)
s.msg("t", "s", "ID Token、访问令牌", kind="ret")
s.msg("s", "j", "取公钥（第一次，或遇到没见过的 kid）")
s.msg("j", "s", "公钥", kind="ret")
s.note("s", "s", "验签名、iss、aud、exp、nonce，再换会话编号", kind="note", width=172)
s.msg("s", "b", "302 回 /me", kind="ret")
y = s.finish()
d.footer(40, y + 16, "读图：浏览器只经手 code、state、nonce 和 code_challenge，凭这些登录不了。令牌和客户端密钥只在两边的服务端之间传。", w=720)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
