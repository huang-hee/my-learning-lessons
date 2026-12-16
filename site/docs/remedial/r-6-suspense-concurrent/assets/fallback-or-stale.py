"""配图：组件挂起时，React 显示占位还是保留旧画面（与 examples/fallback-or-stale.mjs 的 ①～④ 幕对应）。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=13, edge_label_size=14, panel_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "fallback-or-stale")

d = Diagram("挂起时显示占位，还是保留旧画面", "数据没到、组件挂起之后，React 按这两个问题决定", scheme="macaron")

X, W = 60, 320  # 主路径列
RX, RW = 470, 330  # 右侧结果列

start = d.box(X + 20, 120, W - 40, 64, "组件挂起", "use 读到的 Promise 还没完成", role="peach", shape="pill")
urgent = d.box(X, 220, W, 110, "这次渲染是紧急更新吗？", role="apricot", shape="diamond")
fallback = d.box(RX, 235, RW, 80, "显示占位", "已显示的内容被 display: none 藏起来", role="bad")
fresh = d.box(X, 400, W, 110, "最近的 Suspense 边界\n是这次新挂载的吗？", role="apricot", shape="diamond")
new_fallback = d.box(RX, 415, RW, 80, "这个新边界显示占位", "第一次出现，或者 key 变了", role="bad")
keep = d.box(X, 570, W, 80, "保留旧画面", "这次渲染先不提交，数据到了再提交", role="ok")

d.edge(start, urgent, src="B", dst="T")
d.edge(urgent, fallback, "是", src="R", dst="L")
d.edge(urgent, fresh, "否：过渡、延后值", src="B", dst="T")
d.edge(fresh, new_fallback, "是", src="R", dst="L")
d.edge(fresh, keep, "否：已经显示过内容", src="B", dst="T", key=True)

y = d.panel(
    RX,
    540,
    RW,
    "保留旧画面期间",
    [
        "整个更新都停在旧画面：放进过渡的 setQuery，连输入框也停在旧值",
        "要提示「结果正在更新」：看 isPending，或者比较 query 和 deferredQuery",
    ],
)
y = max(y, 650) + 24
d.panel(
    X,
    y,
    RX + RW - X,
    "怎么算紧急",
    [
        "紧急：输入、点击这类事件里直接调用的 setState",
        "不紧急：startTransition 里的更新，useDeferredValue 用新值做的后台渲染",
    ],
    kind="soft",
)
y += 120
d.legend(X, y, [("bad", "显示占位"), ("ok", "保留旧画面"), ("apricot", "判断"), ("edge-key", "延后值列表走的路径")])
d.footer(X, y + 32, "读图：从上往下回答两个问题；粗线是本节搜索框换关键词时走的路径。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
