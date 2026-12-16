"""配图：输入一个字时，一个 Context 和按数据拆开的 Context 各让哪些组件重新渲染。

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
NAME = os.path.join(HERE, "context-rerender")

d = Diagram("Context 的重渲染范围", "输入一个字，只有搜索词变了：两种组织方式各让谁重新渲染", scheme="macaron")

LX, RX, W = 40, 440, 360
event = d.box(250, 110, 340, 52, "setQuery('周')", "只有 query 变了", role="key", shape="pill")
left = d.box(LX, 210, W, 78, "一个 Context", "value 里有 query、selectedId、\nconversations、actions", role="apricot")
right = d.box(RX, 210, W, 78, "按数据拆开", "Query、SelectedId、Conversations、\nActions 各一个", role="apricot")
d.edge(event, left, src="L", dst="T")
d.edge(event, right, src="R", dst="T")

# (名字, 一个 Context 时读什么, 拆开后读什么, 拆开后是否渲染)
rows = [
    ("搜索框", "query", "Query", True),
    ("会话列表", "query 等三项", "Query 等三个", True),
    ("未读数", "conversations", "Conversations", False),
    ("会话详情", "selectedId、conversations", "SelectedId、Conversations", False),
    ("工具栏", "actions", "Actions", False),
]
GY, RH, GAP = 340, 52, 12
gh = 44 + len(rows) * (RH + GAP) + RH + GAP + 6
lg = d.group(LX, GY, W, gh, "读这个 Context 的组件全部渲染")
rg = d.group(RX, GY, W, gh, "只有读到 Query 的组件渲染")
d.edge(left, lg, "value 换了", src="B", dst="T")
d.edge(right, rg, "只有 Query 的 value 换了", src="B", dst="T")

for i, (name, whole, split, rendered) in enumerate(rows):
    y = GY + 44 + i * (RH + GAP)
    d.box(LX + 16, y, W - 32, RH, name, f"读 {whole}：重新渲染", role="bad")
    d.box(
        RX + 16,
        y,
        W - 32,
        RH,
        name,
        f"读 {split}：{'重新渲染' if rendered else '没有渲染'}",
        role="bad" if rendered else "mint",
    )
footer_y = GY + 44 + len(rows) * (RH + GAP)
for x in (LX, RX):
    d.box(x + 16, footer_y, W - 32, RH, "页脚", "不读 Context，作为 children 传入：没有渲染", role="mint")

bottom = d.panel(
    LX,
    GY + gh + 24,
    RX + W - LX,
    "拆开以后还要保证 value 稳定",
    [
        "value 写成 { query, setQuery } 这样的字面量，Provider 每渲染一次就是一个新对象，"
        "改别的状态时它的消费者照样渲染。",
        "原始值直接传；对象用 useMemo 或 useReducer 的 dispatch 保持同一个引用。",
    ],
)
d.legend(LX, bottom + 24, [("bad", "这次重新渲染"), ("mint", "这次没有渲染"), ("apricot", "Context 的组织方式")])
d.footer(LX, bottom + 56, "读图：左右两列是同一组组件，只是 Context 的拆法不同；颜色是输入一个字后的结果。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
