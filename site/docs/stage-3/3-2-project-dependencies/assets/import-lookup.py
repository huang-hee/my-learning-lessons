"""配图：import x 按什么顺序找模块。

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
NAME = os.path.join(HERE, "import-lookup")

d = Diagram("import x 去哪里找", "先看缓存，再按 sys.path 的顺序逐个目录找，找到第一个就停（sys 这类内置模块除外）", scheme="macaron")

FLOW_X, FLOW_W = 40, 250
SIDE_X, SIDE_W = 350, 190
PATH_X, PATH_W = 590, 280
SEARCH_Y, SEARCH_H = 330, 64
PATH_Y, PATH_H = 156, 56

start = d.box(FLOW_X, 120, FLOW_W, 50, "import x", role="ext")
cached = d.box(FLOW_X, 205, FLOW_W, 84, "sys.modules 里有 x？", shape="diamond", role="lav")
hit = d.box(SIDE_X, 221, SIDE_W, 52, "直接拿缓存的模块", "顶层代码不再执行", role="mint")
search = d.box(FLOW_X, SEARCH_Y, FLOW_W, SEARCH_H, "按 sys.path 顺序找", "目录里的 x.py 或 x/ 包", role="key")
found = d.box(FLOW_X, 435, FLOW_W, 84, "找到了吗？", shape="diamond", role="lav")
run = d.box(SIDE_X, 451, SIDE_W, 52, "先存入 sys.modules", "再执行顶层代码", role="mint")
missing = d.box(FLOW_X, 560, FLOW_W, 50, "ModuleNotFoundError", role="bad")

d.edge(start, cached, src="B", dst="T")
d.edge(cached, hit, "有", src="R", dst="L")
d.edge(cached, search, "没有", src="B", dst="T")
d.edge(search, found, src="B", dst="T")
d.edge(found, run, "找到", src="R", dst="L")
d.edge(found, missing, "都没有", src="B", dst="T")

# 右侧：sys.path 的各项，从上到下就是查找顺序
d.text(PATH_X, 120, PATH_W, 24, "sys.path（从上往下找）", size=15, bold=True, align="center")
ENTRIES = [
    ("[0] 脚本所在目录", "python -m 时是当前目录", "apricot"),
    ("PYTHONPATH 里的目录", "设了这个环境变量才有", "ext"),
    ("标准库", "json、tomllib、pathlib…", "lav"),
    ("site-packages", ".venv 里装的包", "lav"),
]
ids = []
y = PATH_Y
for title, sub, role in ENTRIES:
    ids.append(d.box(PATH_X, y, PATH_W, PATH_H, title, sub, role=role))
    y += 76
for a, b in zip(ids, ids[1:], strict=False):
    d.edge(a, b, src="B", dst="T")
# 从结果列与路径列之间的空白通道向上走，避开缓存分支。
path_link_x = (SIDE_X + SIDE_W + PATH_X) // 2
d.edge(
    search,
    ids[0],
    src="R",
    dst="L",
    dashed=True,
    color=d.t.stroke("ext"),
    points=[(path_link_x, SEARCH_Y + SEARCH_H // 2), (path_link_x, PATH_Y + PATH_H // 2)],
)

d.legend(
    40,
    650,
    [("key", "逐个目录查找"), ("apricot", "排在标准库前面"), ("mint", "得到模块"), ("bad", "报错")],
)
FOOTER = "读图：脚本所在目录排在标准库前面，脚本旁边的 json.py 会被当成标准库的 json 导入。"
d.footer(40, 682, FOOTER)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
