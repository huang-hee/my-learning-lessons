"""配图：同一个程序的四种打包结果，jar 里各有什么。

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
NAME = os.path.join(HERE, "jar-layouts")

d = Diagram("四种 jar，里面各有什么", "同一个程序，依赖只有 commons-lang3 一个", scheme="macaron")

cols = [
    ("普通 jar", "java -jar 运行不了", "peach", ["自己的类"], "", "2.8 KB"),
    ("清单加 lib 目录", "要和 lib/ 一起复制", "note", ["自己的类", "清单：主类、类路径"], "lib/commons-lang3.jar", "2.8 KB，另有 lib/"),
    ("shade", "一个文件", "mint", ["自己的类", "清单：主类", "解压后的 lang3 的类"], "", "647 KB"),
    ("Spring Boot", "一个文件", "mint", ["启动器的类", "清单：启动器、主类", "自己的类", "lang3 原样的 jar"], "", "893 KB"),
]
for i, (title, sub, role, parts, outside, size) in enumerate(cols):
    x = 40 + i * 206
    d.group(x, 112, 188, 400, title)
    for j, part in enumerate(parts):
        d.box(x + 10, 156 + j * 72, 168, 54, part, role="lav" if "自己" in part else "apricot" if "lang3" in part else "ext")
    if outside:
        d.box(x + 10, 530, 168, 54, "lib/", "commons-lang3.jar", role="apricot")
    d.box(x + 10, 446, 168, 54, sub, role=role)
    d.text(x, 594, 188, 26, size, size=15, bold=True)

d.legend(40, 642, [("lav", "自己的代码"), ("apricot", "依赖"), ("ext", "清单和启动器"), ("mint", "能单独运行"), ("note", "要带上别的文件"), ("peach", "不能运行")])
d.footer(40, 674, "读图：shade 把所有 jar 的内容倒进一个 jar；Spring Boot 保留原来的 jar，靠自带的启动器读取。", w=800)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
