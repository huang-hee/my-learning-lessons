"""配图：集合框架的接口层次，和各接口常用的实现。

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
NAME = os.path.join(HERE, "collection-types")

d = Diagram("接口说明能做什么，实现决定怎么存", "常用的集合类型各自实现了哪个接口", scheme="macaron")


W = 145
# 最下面一排实现的横坐标
DEQUE, LIST, LINKED, TREE, HASH = 55, 210, 365, 520, 675


def iface(x, y, name, sub, w=W):
    return d.box(x, y, w, 58, name, sub, role="lav")


def impl(x, y, name, sub):
    return d.box(x, y, W, 58, name, sub, role="mint")


d.group(40, 110, 795, 460)
d.text(60, 122, 260, 26, "Collection：一组元素", size=17, bold=True)
collection = iface(360, 130, "Collection", "增、删、遍历", w=155)
queue = iface(DEQUE, 240, "Queue", "从头部取")
sequenced = iface(260, 240, "SequencedCollection", "头尾可取，可反向看", w=200)
set_ = iface(HASH, 240, "Set", "没有重复元素")
d.edge(queue, collection, src="T", dst="B", points=[(127, 214), (437, 214)])
d.edge(sequenced, collection, src="T", dst="B", points=[(360, 214), (437, 214)])
d.edge(set_, collection, src="T", dst="B", points=[(747, 214), (437, 214)])
deque = iface(DEQUE, 370, "Deque", "两头都能进出")
list_ = iface(LIST, 370, "List", "有下标，可重复")
seq_set = iface(435, 370, "SequencedSet", "去重，且有顺序", w=155)
d.edge(deque, queue, src="T", dst="B")
d.edge(deque, sequenced, src="R", dst="B", points=[(205, 399), (205, 334), (360, 334)])
d.edge(list_, sequenced, src="T", dst="B", points=[(282, 334), (360, 334)])
d.edge(seq_set, sequenced, src="T", dst="B", points=[(512, 334), (360, 334)])
d.edge(seq_set, set_, src="R", dst="B", points=[(630, 399), (630, 334), (747, 334)])
array_deque = impl(DEQUE, 490, "ArrayDeque", "循环数组")
array_list = impl(LIST, 490, "ArrayList", "数组")
linked_set = impl(LINKED, 490, "LinkedHashSet", "按插入顺序")
tree_set = impl(TREE, 490, "TreeSet", "按元素排序")
hash_set = impl(HASH, 490, "HashSet", "不保证顺序")
d.edge(array_deque, deque, src="T", dst="B", dashed=True)
d.edge(array_list, list_, src="T", dst="B", dashed=True)
d.edge(linked_set, seq_set, src="T", dst="B", dashed=True, points=[(437, 460), (512, 460)])
d.edge(tree_set, seq_set, src="T", dst="B", dashed=True, points=[(592, 460), (512, 460)])
d.edge(hash_set, set_, src="T", dst="B", dashed=True)

d.group(40, 590, 795, 250)
d.text(60, 602, 420, 26, "Map：从键到值，不是 Collection", size=17, bold=True)
d.text(60, 650, 270, 80, "HashSet 里面就是一个 HashMap，\n元素当键。LinkedHashSet、\nTreeSet 也是这样各配一个 Map。", size=15)
map_ = iface(HASH, 640, "Map", "按键存取")
seq_map = iface(425, 640, "SequencedMap", "头尾可取，可反向看", w=175)
d.edge(seq_map, map_, src="R", dst="L")
linked_map = impl(LINKED, 760, "LinkedHashMap", "插入或访问顺序")
tree_map = impl(TREE, 760, "TreeMap", "按键排序")
hash_map = impl(HASH, 760, "HashMap", "不保证顺序")
d.edge(linked_map, seq_map, src="T", dst="B", dashed=True, points=[(437, 730), (512, 730)])
d.edge(tree_map, seq_map, src="T", dst="B", dashed=True, points=[(592, 730), (512, 730)])
d.edge(hash_map, map_, src="T", dst="B", dashed=True)

d.legend(40, 860, [("lav", "接口"), ("mint", "实现"), ("edge", "继承接口"), ("edge-dashed", "实现接口")])
d.footer(40, 892, "读图：箭头指向上一级。声明变量时写接口，new 的时候才写实现。", w=780)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
