"""配图：环境里的工具各管什么，读仓库里的哪个文件，装出来什么。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=13, edge_label_size=13, band_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "toolchain")

d = Diagram("工具之间的关系", "每个工具读仓库里的哪个文件，装出来什么", scheme="macaron")

W, H = 200, 66
COL = [190, 420, 650, 880]
d.band(40, 120, 1070, 120, "仓库里的文件", "git clone 得到")
d.band(40, 260, 1070, 120, "你装的工具", "第 0 阶段")
d.band(40, 400, 1070, 120, "装出来的东西", "不进版本库")

nvmrc = d.box(COL[0], 147, W, H, ".nvmrc", "Node 的大版本", role="lav", shape="doc")
pkg = d.box(COL[1], 147, W, H, "package.json", "engines、packageManager", role="lav", shape="doc")
lock = d.box(COL[2], 147, W, H, "pnpm-lock.yaml", "每个依赖的精确版本", role="lav", shape="doc")
uvlock = d.box(COL[3], 147, W, H, "pyproject.toml", "和 uv.lock（Python 课）", role="lav", shape="doc")

nvm = d.box(COL[0], 287, W, H, "nvm / fnm", "版本管理器", role="mint")
git = d.box(COL[1], 287, W, H, "Git", "拿到仓库、跟上更新", role="mint")
pnpm = d.box(COL[2], 287, W, H, "pnpm", "装依赖、跑课程命令", role="key")
uv = d.box(COL[3], 287, W, H, "uv", "第 3 阶段前装好", role="mint")

node = d.box(COL[0], 427, W, H, "Node.js", "运行课程命令和代码", role="apricot")
modules = d.box(COL[2], 427, W, H, "node_modules", "每个包一份", role="apricot")
venv = d.box(COL[3], 427, W, H, "Python 与 .venv", "uv 按需下载", role="apricot")

d.edge(nvmrc, nvm, "读", src="B", dst="T")
d.edge(nvm, node, "安装、切换", src="B", dst="T")
d.edge(pkg, pnpm, "指定 pnpm 版本", src="BR", dst="TL", points=[(570, 250), (700, 250)])
d.edge(lock, pnpm, "照着装", src="B", dst="T")
d.edge(pnpm, modules, "pnpm install", src="B", dst="T")
d.edge(uvlock, uv, "读", src="B", dst="T")
d.edge(uv, venv, "uv sync", src="B", dst="T")

later = "Docker 第 6 阶段 · Rust 第 8 阶段 · Java 第 9 阶段 · Go 第 10 阶段：用到时再装"
d.sticky(40, 550, 1070, 44, later, role="note", size=15)

d.legend(
    40,
    620,
    [
        ("lav", "仓库里的文件"),
        ("mint", "管版本的工具"),
        ("key", "最常用的命令入口"),
        ("apricot", "装出来的东西"),
    ],
)
d.footer(40, 652, "读图：Git 把整个仓库拿下来；其余工具从上往下读仓库里写好的版本，装出和别人一样的环境。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
