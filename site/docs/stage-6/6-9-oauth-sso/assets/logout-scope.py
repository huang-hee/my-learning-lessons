"""配图：在电脑上退出身份方之后，通知发给谁，哪些会话结束、哪些还在。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import LessonDiagram, export

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "logout-scope")

d = LessonDiagram("后端通道登出会结束哪些会话", "同一个员工，电脑和手机各登录过一次；现在在电脑上退出身份方", scheme="macaron")
W, H = 270, 84
pc = d.box(40, 130, W, H, "身份方会话 A", sub="电脑，sid = A", role="lav")
phone = d.box(40, 400, W, H, "身份方会话 B", sub="手机，sid = B", role="lav")
t1 = d.box(630, 110, W, H, "差旅会话", sub="电脑，sid = A：结束", role="bad")
f1 = d.box(630, 230, W, H, "财务会话", sub="电脑，sid = A：结束", role="bad")
t2 = d.box(630, 400, W, H, "差旅会话", sub="手机，sid = B：还在", role="mint")
d.edge(pc, t1, "logout_token\n受众 travel，sid = A", src=(1, 0.3), dst=(0, 0.5), points=[(470, 155), (470, 152)])
d.edge(pc, f1, "logout_token\n受众 finance，sid = A", src=(1, 0.75), dst=(0, 0.5), points=[(470, 193), (470, 272)])
d.edge(phone, t2, "这次没有通知", src="R", dst="L", dashed=True)
d.panel(
    40,
    530,
    860,
    "通知里写的是什么，决定结束多少",
    [
        "员工自己退出：通知里有 sid，只结束这一次登录带出来的会话。",
        "管理员停用员工：通知里只有 sub，这个人在所有设备上的会话都结束。",
        "没有登记通知地址的应用收不到通知，会话要等自己到期。",
    ],
)
d.footer(40, 700, "读图：通知由身份方的服务器直接发给应用的服务器，不经过浏览器。", w=860)
export(d, NAME)
