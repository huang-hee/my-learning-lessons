"""配图：刷新页面以后怎样恢复。历史从会话消息读，最后一个任务从它的事件流从头重放。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "restore-sequence")

d = LessonDiagram("刷新以后怎样恢复", "页面只记得一个会话 id，其余都从服务端读回来", scheme="macaron")
sq = d.seq(
    [
        ("store", "sessionStorage", "会话 id", "ext"),
        ("chat", "useChat", "history、turns", "key"),
        ("events", "useRunEvents", "RunState", "lav"),
        ("server", "Agent 服务", "2.19", "ext"),
    ],
    x0=60,
    y0=130,
    gap=270,
    head_w=200,
    head_h=64,
)
sq.msg("chat", "store", "读会话 id")
sq.msg("store", "chat", "ses_…", kind="ret")
sq.msg("chat", "server", "GET /v1/sessions/{id}/messages")
sq.frag("alt", "会话还在", "store", "server")
sq.msg("server", "chat", "全部消息，按写入顺序", kind="ret")
sq.self_msg("chat", "最后一条消息的 run_id 就是最后一个任务，它的消息不进 history", maxw=215)
sq.els("404：会话不在了")
sq.msg("chat", "store", "清掉会话 id，下一条消息开新会话")
sq.end()
sq.msg("chat", "events", "turns 里只有最后一轮：订阅它")
sq.msg("events", "server", "GET /v1/runs/{run_id}/events，不带 Last-Event-ID")
sq.msg("server", "events", "补发 1～n，没结束的接着推", kind="ret")
sq.self_msg("events", "reduceRun 重放：等待确认的卡片也回来了", maxw=215)
sq.note("chat", "server", "画面：history 按消息显示，最后一轮按事件显示；同一段回复不会两边各出现一次", kind="soft", pad=40)
bottom = sq.finish()

d.legend(60, bottom + 30, [("edge", "请求、调用"), ("edge-dashed", "响应、推送"), ("soft", "说明")])
d.footer(60, bottom + 66, "读图：自上而下是时间顺序；alt 框里两段只走一段。")

export(d, NAME)
