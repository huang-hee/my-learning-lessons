"""配图：共用上游连接时的三种竞态。正在断开时又来了订阅、续传的序号比缓存还旧、上游重连期间来了新订阅。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "feed-races")

d = LessonDiagram("共用上游连接的三种竞态", "注册表、RunFeed 和上游之间，事情的先后会变", scheme="macaron")
sq = d.seq(
    [
        ("client", "客户端", "订阅 A、B", "peach"),
        ("feeds", "RunFeeds", "（密钥, 任务）→ RunFeed", "lav"),
        ("feed", "RunFeed", "缓存最近的事件", "key"),
        ("up", "Agent 服务", "事件流", "ext"),
    ],
    x0=40,
    y0=130,
    gap=250,
    head_w=200,
    head_h=64,
)
sq.frag("情况一", "正在断开时又来了订阅", "client", "up", pad=30)
sq.msg("client", "feeds", "退订 A（最后一个）")
sq.msg("feeds", "feed", "dispose()，不留保留期")
sq.self_msg("feeds", "同步地从表里删掉旧的")
sq.msg("client", "feeds", "订阅 B（紧接着到达）")
sq.msg("feeds", "up", "表里没有：建新的 RunFeed，重新打开事件流")
sq.end()
sq.frag("情况二", "B 的 last_seq 比缓存里最早的还早", "client", "up", pad=30)
sq.msg("client", "feed", "订阅 B，last_seq 2；缓存只有 8～10")
sq.msg("feed", "up", "另开一次请求：Last-Event-ID: 2")
sq.msg("up", "feed", "3、4、5……", kind="ret")
sq.msg("feed", "client", "补到 7，和缓存接上：断开这次请求，改从缓存取", kind="ret")
sq.end()
sq.frag("情况三", "上游断线重连期间来了订阅", "client", "up", pad=30)
sq.msg("up", "feed", "事件流在 3 之后断开", kind="ret")
sq.msg("feed", "up", "退避后重连，Last-Event-ID: 3")
sq.msg("client", "feed", "订阅 B，last_seq 0")
sq.msg("feed", "client", "从缓存补发 1～3，不另开上游", kind="ret")
sq.msg("up", "feed", "4、5……（A、B 共用）", kind="ret")
sq.end()
bottom = sq.finish()

d.legend(40, bottom + 30, [("edge", "请求、调用"), ("edge-dashed", "事件、返回")])
d.footer(40, bottom + 66, "读图：三个框是三件互不相关的事，每个框里自上而下是时间顺序。")

export(d, NAME)
