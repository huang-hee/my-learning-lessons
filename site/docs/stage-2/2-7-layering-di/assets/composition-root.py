"""配图：组装根把真实的时钟、编号和仓储交给服务；测试用同一个服务，换一套接法。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(node_size=17, sub_size=14, edge_label_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "composition-root")

d = Diagram("组装根：所有零件在一个地方接起来", "服务只声明要什么；给什么由组装的地方决定", scheme="macaron")



def column(x, title, parts, service_sub, bottom):
    """一组组装：上面三个零件各自直着连到服务，服务再交给最下面的使用方。"""
    d.group(x, 130, 540, 450, title)
    boxes = [d.box(x + 20 + i * 170, 180, 160, 90, name, sub, role=role) for i, (name, sub, role) in enumerate(parts)]
    service = d.box(x + 20, 340, 500, 76, "createSessionService(deps)", service_sub, role="lav")
    for i, part in enumerate(boxes):
        d.edge(part, service, "deps" if i == 1 else None, src="B", dst=((80 + i * 170) / 500, 0))
    user = d.box(x + 20, 480, 500, 76, bottom, role="peach")
    d.edge(service, user, src="B", dst="T")


column(40, "main.ts · createServer（运行时）",
       [("时钟", "new Date()", "apricot"), ("编号", "ses_ + 随机串", "apricot"), ("仓储", "按 --store 选\n内存或 SQLite", "mint")],
       "真实的依赖", "buildApp({ sessions, apiKeys }) → listen")
column(620, "判题 / 单元测试",
       [("固定时钟", "固定在 2031 年", "apricot"), ("固定编号", "ses_judge_1…", "apricot"), ("判题的仓储", "记下每次调用", "mint")],
       "同一份服务代码", "直接调用服务，或交给 buildApp")

d.text(40, 600, 1120, 60,
       "读图：两边的服务是同一份代码，区别只在传进去的依赖。就像同一个组件，页面上传真实的 props，测试里传假的。",
       size=15, color=d.t.muted, valign="top")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
