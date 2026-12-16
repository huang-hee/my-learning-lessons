"""配图：客户端视角的断线续传。带上最后应用的序号重连，服务端补发之后的事件。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "resume-sequence")

d = LessonDiagram("断线续传", "连接断了又连上，页面从断开的地方接着收", scheme="macaron")
sq = d.seq(
    [
        ("hook", "useRunEvents", "run.lastSeq", "peach"),
        ("stream", "事件流接口", "GET …/events", "lav"),
        ("exec", "任务执行", "事件先存再推", "key"),
    ],
    x0=60,
    y0=130,
    gap=330,
    head_w=220,
    head_h=64,
    groups=[("Agent 服务", ["stream", "exec"])],
)
sq.msg("hook", "stream", "连接，不带 Last-Event-ID")
sq.msg("stream", "hook", "retry: 1000，事件 1～3", kind="ret")
sq.note("hook", "exec", "连接断了（断网、空闲超时）：任务照常执行，4～6 号照常存下", kind="soft", pad=40)
sq.self_msg("hook", "按退避等一会儿", maxw=260)
sq.msg("hook", "stream", "重连，Last-Event-ID: 3")
sq.msg("stream", "hook", "补发 4～6，再推实时的 7", kind="ret")
sq.msg("exec", "stream", "终态事件 8")
sq.msg("stream", "hook", "推送 8，随后关闭连接", kind="ret")
sq.self_msg("hook", "收到终态：连接状态 closed，不再重连", maxw=300)
sq.note("hook", "exec", "刷新页面：内存清空，凭任务 id 从头订阅（不带 Last-Event-ID），补发 1～8 重建状态", kind="soft", pad=40)
sq.note("hook", "exec", "发现序号缺口：丢掉已有状态，同样从头订阅", kind="soft", pad=40)
sq.msg("hook", "stream", "已经收到 8，又带 Last-Event-ID: 8 来连")
sq.msg("stream", "hook", "204：任务已结束，游标之后没有事件，停止重连", kind="ret")
bottom = sq.finish()

d.legend(60, bottom + 30, [("edge", "请求"), ("edge-dashed", "响应、推送"), ("soft", "说明")])
d.footer(60, bottom + 66, "读图：自上而下是时间顺序；圆圈里的数字是步骤编号。")

export(d, NAME)
