"""配图：授权码加 PKCE 的完整时序，标出 state、verifier、nonce 在哪一步产生、在哪一步核对。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import LessonDiagram, export

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "code-flow")

d = LessonDiagram("一次登录里的三个随机值", "state、verifier、nonce 都由应用服务端产生，在三个不同的位置核对", scheme="macaron")
sq = d.seq(
    [
        ("user", "浏览器", "员工", "peach"),
        ("app", "应用服务端", "src/index.ts", "mint"),
        ("idp", "身份方", "provider.ts", "lav"),
    ],
    x0=60,
    y0=130,
    gap=360,
    head_w=200,
    head_h=60,
)


def far_msg(a, b, text):
    """跨过中间那条生命线的消息：文字放在靠发送方的半边，不让生命线从字上穿过。"""
    xa, xb = sq.x[a], sq.x[b]
    h = sq._label(xa + (xb - xa) / 4, sq.gap - 40, text, sq.y)
    y = sq.y + h + 5
    d.line(xa, y, xb, y, arrow="block")
    sq._num(xa, y)
    sq.y = y + 24


sq.msg("user", "app", "GET /login")
sq.note("app", "app", "begin：产生 state、verifier、nonce，\n三个原值存在服务端", kind="soft", width=330)
sq.msg("app", "user", "302，地址里带 state、nonce、\nverifier 的 SHA-256")
far_msg("user", "idp", "GET authorize，\n员工在这里确认身份")
far_msg("idp", "user", "302 回到登记过的回调地址，\n带 code 和 state")
sq.msg("user", "app", "GET /callback?code&state")
sq.note("app", "app", "核对 state：这个回调是不是\n这个浏览器发起的", kind="note", width=330)
sq.msg("app", "idp", "POST token：code、verifier 原文、\n客户端密钥")
sq.note("idp", "idp", "核对密钥和 verifier：\n来换的是不是当初那个应用", kind="note", width=330)
sq.msg("idp", "app", "访问令牌、刷新令牌、\nID Token（里面签着 nonce）")
sq.note("app", "app", "核对签名、签发者、受众、时间和 nonce：\n证明是不是为这次登录签的", kind="note", width=330)
sq.msg("app", "user", "302，设置 app_session Cookie")
bottom = sq.finish()
d.footer(60, bottom + 16, "读图：浏览器经手的只有 code、state、nonce 和摘要；密钥、verifier 和令牌只在两个服务端之间传。", w=900)
export(d, NAME)
