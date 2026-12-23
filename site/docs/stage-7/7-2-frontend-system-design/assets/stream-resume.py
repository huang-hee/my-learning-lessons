"""配图：断线续传：先来了 18，从已经应用的 16 续传。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = LessonDiagram("断线续传：游标记「应用到哪」", "先到了 18，缺 17；重连带 16，重复的跳过", scheme="macaron")
sq = d.seq(
    [
        ("page", "对话面板", "看得见的文字", "peach"),
        ("proj", "projection", "游标 = 应用到哪", "lav"),
        ("gate", "gateway", "发请求、管连接", "apricot"),
        ("server", "任务服务", "事件存在库里", "mint"),
    ],
    x0=40, y0=100, gap=262, head_w=205, head_h=64,
)
sq.msg("server", "gate", "16、18（17 丢了）", kind="ret")
sq.msg("gate", "proj", "16：住宿每晚", kind="ret")
sq.msg("proj", "page", "住宿每晚", kind="ret")
sq.msg("gate", "proj", "18：结束", kind="ret")
sq.note("proj", "proj", "缺 17，先不应用 18\n游标仍是 16", kind="note", width=210)
sq.msg("server", "gate", "连接断开", kind="fail", number=False)
sq.msg("page", "gate", "重新订阅，从 16 之后")
sq.msg("gate", "server", "Last-Event-ID: 16")
sq.msg("server", "gate", "16、17、18", kind="ret")
sq.msg("gate", "proj", "16（又来了一遍）", kind="ret")
sq.note("proj", "proj", "不大于游标，跳过", kind="soft", width=190)
sq.msg("gate", "proj", "17：最高 650 元。", kind="ret")
sq.msg("gate", "proj", "18：结束", kind="ret")
sq.msg("proj", "page", "全文，已完成", kind="ret")
bottom = sq.finish()
d.legend(40, bottom + 24, [("edge", "请求"), ("edge-dashed", "推送"), ("note", "不能往下走"), ("soft", "跳过")])
d.footer(40, bottom + 60, "读图：gateway 收到过 18，projection 只应用到 16。续传要带后一个数，带 18 会漏掉 17。")
export(d, NAME)
