"""配图：两位审核人先后同意同一项，后一位的响应还丢了。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "two-reviewers")

d = LessonDiagram("两位审核人，加一次响应丢失", "先写进事件的决定生效；没收到响应，就去读事件", scheme="macaron")
sq = d.seq(
    [
        ("a", "甲的页面", "没有改参数", "peach"),
        ("server", "Agent 服务", "事件是唯一的事实", "mint"),
        ("b", "乙的页面", "把 500 改成了 650", "lav"),
    ],
    x0=40,
    y0=100,
    gap=340,
    head_w=220,
    head_h=64,
)
sq.msg("server", "a", "tool.approval_required", kind="ret")
sq.msg("server", "b", "tool.approval_required", kind="ret")
sq.msg("a", "server", "approve，正文写 500 元")
sq.self_msg("server", "写入 tool.approval_resolved")
sq.msg("server", "a", "200", kind="ret")
sq.msg("b", "server", "approve，正文写 650 元")
sq.self_msg("server", "已有相同决定，不再写事件")
sq.msg("server", "b", "200 在路上丢了", kind="ret")
sq.note("b", "b", "不知道有没有生效，先不重发", kind="note", width=280)
sq.msg("b", "server", "readEvents：读这个任务的事件")
sq.msg("server", "b", "已同意，执行的是 500 元", kind="ret")
sq.note("b", "b", "提示：你的修改没有生效", kind="soft", width=280)
bottom = sq.finish()

d.legend(40, bottom + 24, [("edge", "请求"), ("edge-dashed", "响应、推送"), ("soft", "页面上的说明")])
d.footer(40, bottom + 60, "读图：自上而下是时间顺序。乙就算收到了 200，也要拿事件里的参数和自己提交的比一遍。")

export(d, NAME)
