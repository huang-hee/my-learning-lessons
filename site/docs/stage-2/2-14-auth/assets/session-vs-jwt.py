"""配图：登录会话和 JWT 访问令牌在几个方面的对比。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import LessonDiagram, export

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "session-vs-jwt")

d = LessonDiagram("登录会话和 JWT", "两种「证明我是谁」的凭证：一个是存根的编号，一个是自带签名的声明", scheme="macaron")

COL_W, GAP, TOP, LABEL_W = 320, 18, 200, 150
ROWS = [
    ("凭证里有什么", 84),
    ("每次请求怎么验", 84),
    ("退出、改密码", 96),
    ("被偷了", 84),
    ("适合", 96),
]
cols = [
    ("登录会话", "mint", [
        "一个随机编号，\n本身不含任何信息",
        "查 login_sessions 表：\n编号的哈希在不在、过期没有",
        "删掉那一行，立即失效",
        "在有效期内能冒用；\n服务端删掉就作废",
        "浏览器访问自己的网站：\n放在 HttpOnly Cookie 里",
    ]),
    ("JWT 访问令牌", "peach", [
        "用户编号、受众、过期时间，\n加上签名；谁都能解开看",
        "验签名、alg、exp、aud，\n不用查库",
        "签出去的收不回：\n只能等它过期，或另建黑名单",
        "到期前一直能用：\n有效期要短（几分钟）",
        "服务之间调用、\n有效期很短的票据",
    ]),
]
y = TOP
for label, h in ROWS:
    d.text(20, y, LABEL_W, h, label, size=17, bold=True, align="center")
    y += h + 12
for i, (title, role, cells) in enumerate(cols):
    x = 20 + LABEL_W + i * (COL_W + GAP)
    d.box(x, TOP - 70, COL_W, 56, title, role=role)
    y = TOP
    for (label, h), text in zip(ROWS, cells):
        d.box(x, y, COL_W, h, text, role="white", bold=False, size=15)
        y += h + 12
d.footer(20, y + 10, "读图：差别在「要不要回服务端查一次」。查一次换来随时能撤销；不查换来不用存状态，代价是撤销难。", w=LABEL_W + 2 * COL_W + GAP)
export(d, NAME)
