"""配图：写操作的结果没存下来，进程就重启了。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = LessonDiagram("写操作做完，结果还没存就重启了", "先记下要做什么，再去做；续做时先查，不直接重做", scheme="macaron")
sq = d.seq(
    [
        ("w1", "执行进程", "重启之前", "lav"),
        ("db", "数据库", "运行的存档", "mint"),
        ("ext", "报销系统", "租户的业务系统", "ext"),
        ("w2", "执行进程", "重启之后", "key"),
    ],
    x0=40, y0=100, gap=255, head_w=200, head_h=64,
)
sq.msg("w1", "db", "准备提交报销\n键 = run_81f2:call_7")
sq.msg("w1", "ext", "提交 650 元，键 = run_81f2:call_7")
sq.self_msg("ext", "记下一笔", maxw=110)
sq.msg("ext", "w1", "成功", kind="ret")
sq.note("w1", "w1", "还没存就被停掉", kind="note", width=170)
sq.msg("w2", "db", "哪些运行没办完")
sq.msg("db", "w2", "run_81f2:call_7\n准备过，没有结果", kind="ret")
sq.msg("w2", "ext", "查 run_81f2:call_7 做过没有")
sq.frag("alt", "做过", "db", "w2", pad=90)
sq.msg("ext", "w2", "单号 BX-19", kind="ret")
sq.els("没做过")
sq.msg("w2", "ext", "提交，键还是 run_81f2:call_7")
sq.els("查不到，也不支持去重")
sq.note("w2", "w2", "停下，运行记成\n待核对，等人查", kind="note", width=170)
sq.end()
sq.msg("w2", "db", "存下结果，接着往下走")
bottom = sq.finish()
d.legend(40, bottom + 24, [("edge", "请求"), ("edge-dashed", "返回"), ("note", "不能自动往下走")])
export(d, NAME)
