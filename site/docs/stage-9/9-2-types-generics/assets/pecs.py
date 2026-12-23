"""配图：上界通配符只能读、下界通配符只能写，copyAll 把两者接在一起。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=14, edge_label_size=15, panel_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "pecs")

d = Diagram("从 extends 里读，往 super 里写", "copyAll(List<? extends T> from, List<? super T> to)，这里 T 是 Event", scheme="macaron")

COL1, COL2, W = 60, 480, 330


def side(x, title, items, role):
    d.group(x - 20, 100, W + 40, 250)
    d.text(x, 110, W, 26, title, size=16, bold=True)
    d.text(x, 138, W, 24, "传进来的可能是下面任何一种", size=15)
    boxes = []
    for i, item in enumerate(items):
        boxes.append(d.box(x, 172 + i * 56, W, 46, item, role=role, shape="square"))
    return boxes


side(COL1, "from：List<? extends Event>", ["List<Event>", "List<Delta>", "List<Failed>"], "lav")
side(COL2, "to：List<? super Event>", ["List<Event>", "List<Object>"], "peach")

read_ok = d.box(COL1, 384, W, 62, "能读：T item = from.get(0)", "不管哪一种，元素都是 Event", role="ok")
d.box(COL1, 462, W, 62, "不能写：from.add(…)", "可能本来就是 List<Delta>", role="bad")
write_ok = d.box(COL2, 384, W, 62, "能写：to.add(item)", "不管哪一种，都放得下 Event", role="ok")
d.box(COL2, 462, W, 62, "读出来只是 Object", "可能本来就是 List<Object>", role="bad")
d.edge(read_ok, write_ok, label="item", src="R", dst="L", key=True)

d.panel(40, 546, 790, "只读用 extends，只写用 super，又读又写就不用通配符", [
    "数据从这个参数里出来（生产者）：? extends T",
    "数据进到这个参数里去（消费者）：? super T",
])

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
