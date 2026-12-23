"""配图：对接服务和另外三方各说什么话，凭什么互相相信。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=14, edge_label_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "parties")

d = Diagram("对接服务和另外三方", "每条边界上，认人的办法都不一样", scheme="macaron")
user = d.box(40, 112, 240, 62, "浏览器", "申请人、批准人", role="apricot")
idp = d.box(580, 112, 240, 62, "身份提供方", "公司的统一登录", role="apricot")
d.line(280, 143, 580, 143, arrow="block")
d.text(284, 114, 292, 24, "① 登录：跳过去，带授权码回来", size=14, align="center")

d.group(40, 262, 780, 304)
d.text(280, 270, 300, 26, "对接服务（本节写的）", size=15, bold=True, align="center")
api = d.box(60, 304, 330, 60, "审批接口", "提交、决定、查审计", role="mint")
login = d.box(470, 304, 330, 60, "登录", "授权码加 PKCE，验 ID Token", role="mint")
db = d.box(60, 400, 740, 56, "PostgreSQL", "approvals　outbox　inbox　audit", role="lav")
send = d.box(60, 490, 330, 60, "发送线程", "超时、重试、熔断", role="mint")
hook = d.box(470, 490, 330, 60, "回调接口", "验签、记下来、马上回答", role="mint")
d.line(160, 174, 160, 304, arrow="block")
d.text(170, 188, 250, 50, "③ 提交和决定\n凭会话 Cookie 认人", size=14)
d.line(700, 304, 700, 174, arrow="block")
d.text(440, 188, 250, 50, "② 用授权码换 ID Token\n凭客户端密钥认我们", size=14, align="right")
d.line(225, 364, 225, 400, arrow="block")
d.line(225, 490, 225, 456, arrow="block")
d.line(635, 490, 635, 456, arrow="block")

ent = d.box(40, 676, 780, 60, "企业审批系统", "登记决定，办结以后通知我们", role="apricot")
d.line(160, 550, 160, 676, arrow="block")
d.text(170, 588, 250, 50, "④ 登记决定\n凭 API 密钥认我们", size=14)
d.line(700, 676, 700, 550, arrow="block")
d.text(440, 588, 250, 50, "⑤ 回调：办好了\n凭 HMAC 签名认它", size=14, align="right")
d.text(40, 750, 780, 26, "读图：绿色是本节的代码，黄色在服务外面。箭头从主动发起的一方指向另一方。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
