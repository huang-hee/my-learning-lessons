"""配图：授权码加 PKCE 的完整流程，标出 state 和 code_verifier 各在哪一步被核对、防的是什么。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import LessonDiagram, export

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "oauth-pkce")

d = LessonDiagram("授权码加 PKCE", "用户在本站点「用第三方登录」，本站拿到的是授权服务器确认过的用户编号", scheme="macaron")
sq = d.seq(
    [
        ("browser", "浏览器", "用户", "peach"),
        ("site", "本站服务端", "app.ts + oauth.ts", "mint"),
        ("as", "授权服务器", "dev/oauth-server.ts", "lav"),
    ],
    x0=60,
    y0=130,
    gap=340,
    head_w=220,
    head_h=64,
)
sq.msg("browser", "site", "GET /oauth/start?returnTo=/sessions/ses_1")
sq.self_msg("site", "生成 state、code_verifier，存在服务端；\ncode_challenge = SHA-256(code_verifier)", maxw=300)
sq.msg("site", "browser", "302 到 /authorize?state&code_challenge", kind="ret")
sq.msg("browser", "as", "GET /authorize?…")
sq.msg("as", "browser", "同意页：用户点「同意」", kind="ret")
sq.msg("as", "browser", "302 到 redirect_uri?code&state", kind="ret")
sq.msg("browser", "site", "GET /oauth/callback?code&state")
sq.note("site", "site", "核对 state：不是这个浏览器发起的就拒绝（防诱导打开别人的回调）", kind="key", width=420)
sq.msg("site", "as", "POST /token：code + code_verifier")
sq.note("as", "as", "SHA-256(code_verifier) 要等于 code_challenge（防偷来的授权码）；授权码只能用一次", kind="key", width=420)
sq.msg("as", "site", "access_token", kind="ret")
sq.msg("site", "as", "GET /userinfo（Bearer access_token）")
sq.msg("as", "site", "{ sub: 'sub-alice' }", kind="ret")
sq.msg("site", "browser", "302 到 returnTo + Set-Cookie: sid", kind="ret")
bottom = sq.finish()
d.footer(60, bottom + 16, "读图：code_verifier 从头到尾只在本站服务端和授权服务器之间传，浏览器地址栏里只出现它的哈希。", w=980)
export(d, NAME)
