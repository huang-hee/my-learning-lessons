"""配图：契约测试放在哪里：规格在中间，实现拿真实响应对规格，使用方照规格写。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(node_size=16, sub_size=13, edge_label_size=13, band_size=16)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "contract-placement")

d = Diagram("契约测试放在哪里", "接口的形状由规格说了算：实现方对着它测，使用方照着它写", scheme="macaron")

impl_group = d.group(40, 116, 280, 400, "实现方")
d.box(60, 170, 240, 80, "会话服务", "本节的 src/", role="white")
d.box(60, 280, 240, 80, "Agent 服务（Node）", "2.19", role="white")
d.box(60, 390, 240, 80, "其他语言的实现", "后面几个阶段", role="white")

spec = d.box(400, 170, 220, 110, "规格 spec/", "openapi.json + JSON Schema", role="apricot")
tests = d.box(400, 390, 220, 80, "契约测试", "发真实请求、对照规格", role="key")

d.group(700, 116, 280, 400, "使用方")
web = d.box(720, 170, 240, 80, "前端页面", "按字段名、状态码分支", role="mint")
d.box(720, 280, 240, 80, "实时网关", "2.20", role="mint")
d.box(720, 390, 240, 80, "别人写的客户端", "只看规格，不看代码", role="mint")

d.edge(tests, spec, "对照", src="T", dst="B")
d.edge(tests, impl_group, "请求", src="L", dst="R")
d.edge(web, spec, "照着写", src="L", dst="R")

d.legend(40, 540, [("white", "实现"), ("key", "契约测试"), ("apricot", "规格"), ("mint", "使用方")])
d.footer(40, 572, "读图：同一套契约测试可以测任何一种语言的实现；实现改了形状，先过不了的是契约测试，而不是用户。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
