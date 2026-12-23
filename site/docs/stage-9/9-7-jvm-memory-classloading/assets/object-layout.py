"""配图：ToolCall 对象和 int[3] 的每个字节。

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
NAME = os.path.join(HERE, "object-layout")

d = Diagram("一个对象在堆里占的 32 个字节", "字段的顺序由虚拟机重排，总长补齐到 8 的倍数", scheme="macaron")

U = 25
X = 40


def cells(y, parts):
    x = X
    at = 0
    for size, title, sub, role in parts:
        d.box(x, y, size * U - 4, 78, title, sub, role=role, size=15)
        d.text(x - 6, y + 82, 40, 22, str(at), size=14)
        x += size * U
        at += size
    d.text(x - 14, y + 82, 40, 22, str(at), size=14)


d.text(40, 112, 700, 28, "ToolCall：3 个基本类型字段，1 个引用", size=17, bold=True)
cells(148, [
    (8, "标记字", "锁、分代年龄、哈希码", "lav"),
    (4, "类指针", "压缩后 4", "lav"),
    (4, "attempts", "int", "mint"),
    (8, "startedAt", "long", "mint"),
    (4, "approved", "1 + 空 3", "peach"),
    (4, "name", "压缩引用", "apricot"),
])
d.text(40, 290, 700, 28, "int[3]：对象头里多一个长度", size=17, bold=True)
cells(326, [
    (8, "标记字", "锁、分代年龄、哈希码", "lav"),
    (4, "类指针", "压缩后 4", "lav"),
    (4, "长度", "3", "lav"),
    (12, "3 个 int", "12 字节", "mint"),
    (4, "填充", "补到 32", "ext"),
])
d.legend(40, 470, [("lav", "对象头"), ("mint", "数据"), ("apricot", "引用"), ("peach", "有空隙"), ("ext", "填充")])
d.footer(40, 502, "读图：下面的数字是字节偏移，和 JOL 输出里的 OFF 一列对应。", w=780)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
