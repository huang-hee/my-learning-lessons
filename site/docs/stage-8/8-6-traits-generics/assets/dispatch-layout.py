"""配图：静态分发生成两份代码直接跳转，动态分发的引用带两个指针，经方法表找到 get。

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
NAME = os.path.join(HERE, "dispatch-layout")

d = Diagram("一个在编译时选好，一个在运行时查表", "同一句 store.get(id)，两种入口各自怎样找到实现", scheme="macaron")


def cell(x, y, w, value, role, h=44):
    return d.box(x, y, w, h, value, role=role, shape="square", bold=False)


# 静态分发
d.group(40, 110, 780, 196)
d.text(60, 122, 600, 24, "静态分发：编译器为每种类型各生成一份 read_static", size=16, bold=True)
for y, name in [(162, "Memory"), (232, "Folder")]:
    call = cell(60, y, 280, f"read_static::<{name}>", "lav", 48)
    body = cell(520, y, 280, f"{name} 的 get", "mint", 48)
    d.edge(call, body, src="R", dst="L", label="直接调用，可内联")

# 动态分发
d.group(40, 326, 780, 396)
d.text(60, 338, 600, 24, "动态分发：read_dynamic 只有一份", size=16, bold=True)
d.text(60, 370, 260, 22, "store: &dyn PolicyStore", size=16, bold=True)
d.text(60, 392, 260, 20, "16 字节，两个指针", size=14, color=d.t.muted)
data = cell(60, 420, 130, "数据指针", "peach")
table = cell(190, 420, 130, "方法表指针", "peach")

d.text(60, 606, 260, 22, "Memory 的值", size=16, bold=True)
d.text(60, 628, 260, 20, "不带任何类型标记", size=14, color=d.t.muted)
value = cell(60, 552, 260, "text: String", "sage")
d.edge(data, value, src="B", dst=(65 / 260, 0), points=[(125, 508)])

d.text(430, 370, 200, 22, "Memory 的方法表", size=16, bold=True)
d.text(430, 392, 380, 20, "每种类型一张，在程序文件里只读", size=14, color=d.t.muted)
first = cell(430, 420, 170, "清理函数", "apricot")
cell(430, 464, 170, "大小 24", "apricot")
cell(430, 508, 170, "对齐 8", "apricot")
slot = cell(430, 552, 170, "get 的地址", "apricot")
d.edge(table, first, src="R", dst="L")
body = cell(430, 650, 370, "Memory 的 get", "mint", 48)
d.edge(slot, body, src="B", dst=(85 / 370, 0), label="运行时才跳过去")

d.legend(40, 742, [("lav", "调用方代码"), ("mint", "方法代码"), ("peach", "胖指针"), ("apricot", "方法表"), ("sage", "数据")])
d.footer(40, 772, "读图：换成 Folder 时，两个指针指向别处，read_dynamic 的代码不变。", w=780)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
