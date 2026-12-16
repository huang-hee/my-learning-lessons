"""配图：日志、指标、链路各回答什么问题，排查时怎样从一种跳到另一种。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import SMALL, LessonDiagram, export

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "three-signals")

d = LessonDiagram(
    "三种数据，各回答一个问题",
    "用户说「刚才那次回复特别慢」：先看指标确认，再看链路找到慢的那一步，最后看日志找原因",
    scheme="macaron",
)

COL_W, GAP, X0, Y0 = 270, 150, 40, 130
cols = [
    ("指标", "整体怎么样？", "mint", [
        "按时间累加的数字：计数器、直方图",
        "比如：首字时间的 P95 是多少",
        "P95 涨了、错误率高了就告警",
        "量小：和请求数无关，只和序列数有关",
    ]),
    ("链路", "这一次慢在哪一步？", "lav", [
        "一次请求的 span 树：每步多长、谁调了谁",
        "比如：请求 → 模型 → 工具，各多长",
        "跨服务用 traceparent 请求头接上",
        "量大：通常只留一部分（采样）",
    ]),
    ("日志", "这一步具体发生了什么？", "peach", [
        "一行一个 JSON 事件，带上下文字段",
        '比如：reqId、trace_id、msg、err',
        "带着错误、cause 链和堆栈",
        "量最大：级别和内容要节制，密钥要遮住",
    ]),
]
ids = []
for i, (name, question, role, lines) in enumerate(cols):
    x = X0 + i * (COL_W + GAP)
    ids.append(d.box(x, Y0, COL_W, 74, name, question, role=role, size=22))
    d.panel(x, Y0 + 92, COL_W, "", lines, kind="soft", h=180)

# 排查顺序：指标 → 链路 → 日志
for a, b, label in ((0, 1, "挑慢的 trace"), (1, 2, "按 trace_id 查")):
    d.edge(ids[a], ids[b], label, src="R", dst="L", key=True)

bottom = Y0 + 92 + 180
d.footer(
    X0,
    bottom + 26,
    "读图：三种数据靠同一组编号连起来——日志里带 trace_id、span_id，链路里能看到同一个 trace 的每个 span；指标不带编号，只告诉你什么时候、哪类请求变慢了。",
    w=3 * COL_W + 2 * GAP,
)
export(d, NAME)
