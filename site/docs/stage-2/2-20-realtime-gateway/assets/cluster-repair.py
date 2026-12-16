"""配图：多实例之间的会话通知。正常时经 Redis 发布订阅转发；实例和 Redis 断线期间漏掉的，重连后回上游按序号补齐。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "cluster-repair")

d = LessonDiagram("会话通知：Redis 传话，上游兜底", "发布订阅至多投递一次，丢了就回 Agent 服务按序号补", scheme="macaron")
sq = d.seq(
    [
        ("a", "网关实例 A", "有人在这里发起任务", "key"),
        ("redis", "Redis", "频道 gw:session:ses_1", "mint"),
        ("b", "网关实例 B", "窗口订阅着 ses_1", "lav"),
        ("up", "Agent 服务", "会话消息", "ext"),
    ],
    x0=40,
    y0=130,
    gap=250,
    head_w=200,
    head_h=64,
)
sq.msg("a", "up", "POST /v1/runs（会话里第 2 个任务）")
sq.msg("a", "up", "读会话消息：它是第 2 条 user 消息 → seq 2")
sq.msg("a", "redis", "PUBLISH run.created seq 2")
sq.msg("redis", "b", "seq 2：正好是下一个，发给窗口", kind="ret")
sq.note("a", "up", "B 和 Redis 的连接断了一会儿", kind="soft", pad=30)
sq.msg("a", "redis", "PUBLISH run.created seq 3")
sq.msg("redis", "b", "B 不在线：这条丢了，不会重发", kind="fail")
sq.msg("b", "redis", "重新连上，补订频道")
sq.msg("b", "up", "回上游读会话消息")
sq.msg("up", "b", "1、2、3：补发 seq 3", kind="ret")
sq.note("a", "up", "平时收到的序号跳了（收到 5，已知 3），同样回上游补 4", kind="soft", pad=30)
bottom = sq.finish()

d.legend(40, bottom + 30, [("edge", "请求、发布"), ("edge-dashed", "推送、返回"), ("soft", "说明")])
d.footer(40, bottom + 66, "读图：自上而下是时间顺序；以叉结尾的那条消息没有送到。")

export(d, NAME)
