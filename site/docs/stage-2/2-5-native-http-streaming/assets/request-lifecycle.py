"""配图：一个流式请求从建立连接到响应结束的生命周期。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "request-lifecycle")

d = LessonDiagram("一个流式请求的生命周期", "请求头先到，请求体和响应体都是流；响应头只在第一片之前发一次", scheme="macaron")
sq = d.seq(
    [
        ("client", "客户端", "浏览器或 curl", "peach"),
        ("server", "http.Server", "Node 内置", "lav"),
        ("handler", "处理函数", "handle / streamReply", "key"),
        ("model", "模型", "异步生成器", "mint"),
    ],
    x0=40,
    y0=130,
    gap=250,
    head_w=190,
    head_h=64,
    groups=[("服务端进程（一直运行）", ["server", "handler", "model"])],
)
sq.msg("client", "server", "建立 TCP 连接（connection）")
sq.msg("client", "server", "请求头：POST /api/chat")
sq.msg("server", "handler", "request 事件：拿到 req、res")
sq.msg("client", "handler", "请求体一片片到（req 是可读流）")
sq.self_msg("handler", "读完、限长、解析 JSON")
sq.msg("handler", "model", "model(messages, signal)")
sq.msg("model", "handler", "第一片", kind="ret")
sq.msg("handler", "client", "状态行 + 响应头（只此一次）+ delta", kind="ret")
sq.frag("loop", "每一片", "client", "model", pad=30)
sq.msg("model", "handler", "下一片", kind="ret")
sq.msg("handler", "client", "delta（write 返回 false 就等 drain）", kind="ret")
sq.end()
sq.msg("handler", "client", "done，res.end()（finish）", kind="ret")
sq.note("client", "model", "连接留着给下一个请求复用（keep-alive），空闲超过 keepAliveTimeout 才关", kind="soft", pad=30)
bottom = sq.finish()

d.legend(40, bottom + 30, [("edge", "发出的数据、调用"), ("edge-dashed", "返回的数据")])
d.footer(40, bottom + 66, "读图：自上而下是时间顺序。PHP 里每个请求从头跑到尾就结束；这里 http.Server 一直在，同一个进程处理所有连接。")

export(d, NAME)
