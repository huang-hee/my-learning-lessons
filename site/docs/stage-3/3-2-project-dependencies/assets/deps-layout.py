"""配图：Node.js 和 Python 的依赖放在哪里、怎样被找到。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=13)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "deps-layout")

d = Diagram("依赖装在哪、怎样被找到", "同一个项目，Node.js 和 Python 的做法对照", scheme="macaron")

BAND_X, BAND_W, LABEL_W = 40, 840, 130
COL1, COL2 = 190, 595
CARD_W, CARD_H = 275, 60

# Node.js：从代码所在目录往上，逐级找 node_modules；同一个包可以有几个版本
y = 120
d.band(BAND_X, y, BAND_W, 250, "Node.js", "pnpm、npm", label_w=LABEL_W)
app = d.box(COL1, y + 20, CARD_W, CARD_H, "src/app.js", "import a from 'a'", role="ext")
up = d.box(COL1, y + 110, CARD_W, CARD_H, "往上一级目录找", "../node_modules、../../node_modules", role="ext")
a1 = d.box(COL2, y + 20, CARD_W, CARD_H, "node_modules/a", "a 1.x：项目自己用的", role="lav")
a2 = d.box(COL2, y + 110, CARD_W, CARD_H, "node_modules/b/node_modules/a", "a 2.x：b 自己用的", role="key")
d.edge(app, a1, "先找这里", src="R", dst="L")
d.edge(app, up, "找不到", src="B", dst="T")
d.text(COL2, y + 190, CARD_W, 40, "同一个包可以同时有几个版本", size=14, color=d.t.muted, align="center")

# Python：只在当前解释器的 sys.path 里找；一个环境里每个包只有一个版本
y = 390
d.band(BAND_X, y, BAND_W, 250, "Python", "uv、pip", label_w=LABEL_W)
cli = d.box(COL1, y + 20, CARD_W, CARD_H, "src/pin_check/cli.py", "import packaging", role="ext")
python = d.box(COL1, y + 110, CARD_W, CARD_H, ".venv/bin/python", "运行代码的解释器", role="ext")
site = d.box(COL2, y + 20, CARD_W, CARD_H, ".venv/…/site-packages", "packaging 26.4、pytest 9.2.0…", role="lav")
base = d.box(COL2, y + 110, CARD_W, CARD_H, "Python 安装目录", "标准库；.venv/bin/python 指向这里", role="lav")
d.edge(cli, site, "按 sys.path 找", src="R", dst="L")
d.edge(python, base, "链接到", src="R", dst="L")
d.text(COL2, y + 190, CARD_W, 40, "一个环境里每个包只有一个版本", size=14, color=d.t.muted, align="center")

d.legend(40, 662, [("ext", "代码和解释器"), ("lav", "装好的包"), ("key", "同名包的第二个版本")])
FOOTER = "读图：Node.js 按代码所在目录往上找；Python 不看代码在哪，只看用哪个解释器运行。"
d.footer(40, 694, FOOTER)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
