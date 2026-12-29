"""配图：客户只有 SAML 时的两种接法。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import LessonDiagram, export

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "saml-broker")

d = LessonDiagram("客户只有 SAML 时的两种接法", "差别在谁来处理 XML 和证书", scheme="macaron")
H = 84
d.text(40, 112, 860, 30, "接法一：应用里装一个 SAML 库", size=18, bold=True)
a1 = d.box(40, 150, 330, H, "差旅应用", sub="业务代码 + SAML 库", role="mint")
i1 = d.box(630, 150, 270, H, "客户的身份平台", sub="只支持 SAML", role="lav")
d.edge(i1, a1, "断言 XML，发到 ACS 地址", src="L", dst="R")
d.text(40, 290, 860, 30, "接法二：中间放一个身份代理", size=18, bold=True)
a2 = d.box(40, 330, 220, H, "差旅应用", sub="本课的代码不变", role="mint")
a3 = d.box(40, 450, 220, H, "财务应用", sub="本课的代码不变", role="mint")
broker = d.box(400, 390, 200, H, "身份代理", sub="SAML 转成 OIDC", role="key")
i2 = d.box(740, 390, 200, H, "客户身份平台", sub="只支持 SAML", role="lav")
d.edge(broker, a2, "OIDC", src=(0, 0.3), dst=(1, 0.5), points=[(330, 415), (330, 372)])
d.edge(broker, a3, "OIDC", src=(0, 0.7), dst=(1, 0.5), points=[(330, 449), (330, 492)])
d.edge(i2, broker, "断言 XML", src="L", dst="R")
d.panel(
    40,
    570,
    900,
    "怎么选",
    [
        "只有一个应用、客户不让多部署东西：接法一，库要选有人维护的。",
        "应用不止一个，或者还要接别的客户：接法二，证书和 XML 只在一处处理。",
    ],
)
export(d, NAME)
