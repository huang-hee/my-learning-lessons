"""配图：useStore 里 getSnapshot 的两层缓存：先看状态和 selector 换没换，再用 isEqual 比较选出的结果。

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
NAME = os.path.join(HERE, "snapshot-cache")

d = Diagram("getSnapshot 返回什么", "同一份数据必须返回同一个引用，React 才知道「没变」", scheme="macaron")

X, W = 60, 300  # 主列
RX, RW = 450, 300  # 结果列
start = d.box(X, 110, W, 64, "React 调用 getSnapshot()", "渲染时，和 store 通知变化后", role="peach", shape="pill")

d.group(X - 20, 200, RX + RW - X + 40, 150, "第 3 步：按状态缓存", dashed=True)
same = d.box(X, 232, W, 104, "状态和 selector\n都没换？", role="apricot", shape="diamond")
cached = d.box(RX, 252, RW, 64, "返回上次的结果", "同一个引用", role="mint")

select = d.box(X, 396, W, 64, "next = selector(state)", "可能是新对象", role="lav")

d.group(X - 20, 484, RX + RW - X + 40, 150, "第 4 步：比较内容", dashed=True)
equal = d.box(X, 516, W, 104, "isEqual(上次的结果,\nnext)？", role="apricot", shape="diamond")
kept = d.box(RX, 536, RW, 64, "仍返回上次的结果", "内容没变，引用也不变", role="mint")

fresh = d.box(X, 684, W, 64, "记下并返回 next", "引用变了，组件重新渲染", role="key")

d.edge(start, same, src="B", dst="T")
d.edge(same, cached, "是", src="R", dst="L")
d.edge(same, select, "否", src="B", dst="T")
d.edge(select, equal, src="B", dst="T")
d.edge(equal, kept, "是", src="R", dst="L")
d.edge(equal, fresh, "否", src="B", dst="T", key=True)

bottom = d.panel(
    X - 20,
    776,
    RX + RW - X + 40,
    "React 拿到返回值以后",
    [
        "用 Object.is 和上一次比较，不同就重新渲染组件。",
        "开发模式下会多调用一次比较，两次结果不同就报："
        "The result of getSnapshot should be cached to avoid an infinite loop。",
        "每次都返回新对象：渲染后再比较，又不同，又渲染，几十次后抛出 Maximum update depth exceeded。",
    ],
    h=118,
)
d.legend(X - 20, bottom + 24, [("apricot", "判断"), ("mint", "返回旧引用"), ("key", "返回新引用")])
d.footer(X - 20, bottom + 56, "读图：只有走到最下面那一格，组件才会重新渲染；虚线框标出动手写第 3、4 步各加的判断。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
