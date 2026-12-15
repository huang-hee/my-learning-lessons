"""配图：断线续传的时序。先订阅再补发、按序号去重；断线期间任务继续，重连时从最后收到的序号之后补发。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "resume-sequence")

d = LessonDiagram("断线续传", "连接断开又重连时，事件怎样做到不重不漏", scheme="macaron")
sq = d.seq(
    [
        ("client", "客户端", "记住最后的序号", "peach"),
        ("stream", "事件流接口", "routes/events.ts", "lav"),
        ("bus", "EventBus", "进程内存", "lav"),
        ("db", "SQLite", "events 表", "mint"),
        ("exec", "执行器", "经 RunEvents 写事件", "key"),
    ],
    x0=40,
    y0=130,
    gap=190,
    head_w=170,
    head_h=64,
    groups=[("Agent 服务进程", ["stream", "bus", "db", "exec"])],
)
sq.msg("client", "stream", "GET …/events（after=0）")
sq.msg("stream", "bus", "先订阅，实时事件先攒着")
sq.msg("stream", "db", "再查 seq > 0 → 1～3")
sq.msg("stream", "client", "补发 1～3，再发攒下的", kind="ret")
sq.frag("loop", "任务执行中", "client", "exec", pad=30)
sq.msg("exec", "db", "事务写入 seq = 4")
sq.msg("exec", "bus", "提交后发布 4")
sq.msg("bus", "stream", "4", kind="ret")
sq.msg("stream", "client", "id: 4（去重后发出）", kind="ret")
sq.end()
sq.note("client", "exec", "连接断开（刷新页面、断网）：订阅被取消，任务照常执行，5～7 照常落库", kind="soft", pad=30)
sq.msg("client", "stream", "重连，Last-Event-ID: 4")
sq.msg("stream", "bus", "先订阅")
sq.msg("stream", "db", "查 seq > 4 → 5～7")
sq.msg("stream", "client", "补发 5～7，再接实时事件", kind="ret")
sq.msg("exec", "db", "写终态，seq = 8")
sq.msg("stream", "client", "id: 8，发完关闭连接", kind="ret")
sq.msg("client", "stream", "重连，Last-Event-ID: 8")
sq.msg("stream", "client", "204：已结束，停止重连", kind="ret")
bottom = sq.finish()

d.legend(40, bottom + 30, [("edge", "请求、写入"), ("edge-dashed", "返回、推送"), ("soft", "说明")])
d.footer(40, bottom + 66, "读图：自上而下是时间顺序；loop 框里的四步对每个新事件重复一次。")

export(d, NAME)
