"""配图：一份状态该放在哪里的判断顺序，以及三种共享方式各自的代价。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=13, edge_label_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "placement-decision")

d = Diagram("状态放在哪里", "从上往下问，第一个答「是」的地方就是它的位置", scheme="macaron")

QX, QW, QH = 60, 270, 104  # 判断列
RX, RW, RH = 420, 330, 68  # 结果列
STEP = 132
Y0 = 120

questions = [
    ("从服务端取来的？", ("服务端数据", "交给请求缓存库，5.4 讲", "slate")),
    ("能由别的数据算出来？", ("不存，渲染时算", "筛选结果、未读总数", "mint")),
    ("要能分享链接、\n刷新后还在？", ("放进 URL", "查询参数，由路由读写", "mint")),
    ("只有一个组件用？", ("组件自己的 useState", "输入框草稿、展开收起", "lav")),
    ("读它的组件\n离得近？", ("提升到最近公共父组件", "本节第 1 版：状态提升", "lav")),
    ("很少变，或读它的\n组件都要跟着变？", ("Context", "本节第 2 版：按数据拆开", "lav")),
]

prev = None
for i, (question, (title, sub, role)) in enumerate(questions):
    y = Y0 + i * STEP
    q = d.box(QX, y, QW, QH, question, role="apricot", shape="diamond")
    r = d.box(RX, y + (QH - RH) / 2, RW, RH, title, sub, role=role)
    d.edge(q, r, "是", src="R", dst="L")
    if prev is not None:
        d.edge(prev, q, "否", src="B", dst="T")
    prev = q

store_y = Y0 + len(questions) * STEP + 6
store = d.box(QX, store_y, QW, RH, "外部 store + selector", "本节第 3 版", role="key")
d.edge(prev, store, "否", src="B", dst="T", key=True)

bottom = d.panel(
    RX,
    store_y - 34,
    RW,
    "三种共享方式的代价",
    [
        "状态提升：父组件以下整棵子树跟着渲染",
        "Context：读它的组件全部渲染，要按数据拆开",
        "外部 store：订阅和比较要自己写，或者交给库",
    ],
)
d.legend(
    QX,
    bottom + 24,
    [
        ("apricot", "判断"),
        ("slate", "另一类数据"),
        ("mint", "不必当共享状态"),
        ("lav", "React 自带的放法"),
        ("key", "外部 store"),
    ],
)
d.footer(QX, bottom + 56, "读图：右侧每一格是左边那个问题答「是」时的放法；最后一个「否」落到外部 store。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
