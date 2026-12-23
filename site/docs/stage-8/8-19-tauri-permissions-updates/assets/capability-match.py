"""配图：一次插件调用怎样匹配能力文件和作用域

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=14, edge_label_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "capability-match")

d = Diagram("能不能读这个文件，问四次", "任何一问答不上，就是拒绝", scheme="macaron")

X, W, H = 40, 330, 76
steps = [
    ("页面来自哪里", "默认只认应用自带的页面"),
    ("哪几份能力文件列出了这个窗口", "windows 按窗口的 label 匹配"),
    ("其中有没有放行这条命令", "fs:allow-read-text-file"),
    ("路径在不在作用域里", "deny 命中就拒绝，再看 allow"),
]
ids = []
for i, (title, note) in enumerate(steps):
    ids.append(d.box(X, 100 + i * 122, W, H, title, note, role="lav"))
ok = d.box(X, 100 + 4 * 122, W, H, "读取文件", "把内容交给页面", role="mint")
for a, b in zip(ids, ids[1:] + [ok]):
    d.edge(a, b, src="B", dst="T")

FX, FW = 470, 300
outs = [
    ("外部网页", "read_note not allowed …"),
    ("没有配置的窗口", "fs.read_text_file not allowed"),
    ("只给了事件权限的窗口", "fs.read_text_file not allowed"),
    ("salary.txt、update.json", "forbidden path: …"),
]
for i, ((title, note), src) in enumerate(zip(outs, ids)):
    out = d.box(FX, 100 + i * 122, FW, H, title, note, role="peach")
    d.edge(src, out, "拒绝", src="R", dst="L")

d.text(40, 684, 730, 24, "读图：前三问由每条命令自带，第四问只有 fs、http 这类带作用域的插件才有。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
