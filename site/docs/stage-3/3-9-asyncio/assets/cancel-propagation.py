"""配图：从外面取消 fetch_all 时，取消怎样一层层传进去、清理完再传出来。

对应 pnpm lesson demo 3.9 第 ③ 幕：6 个一直不响应的请求、limit=3，0.8 秒后取消整个 fetch_all。
依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=15, sub_size=13)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "cancel-propagation")

SUBTITLE = "调用方取消 fetch_all 之后，每一层各做了什么"
d = Diagram("取消从外到内，再从内到外", SUBTITLE, scheme="macaron")
sq = d.seq(
    [
        ("caller", "调用方", "持有 fetch_all 的任务", "peach"),
        ("group", "fetch_all", "async with TaskGroup", "lav"),
        ("child", "子任务 ×6", "fetch_one", "mint"),
        ("server", "本地服务器", "3 个连接进行中", "ext"),
    ],
    x0=60,
    y0=130,
    gap=230,
    head_w=180,
    groups=[("同一个 fetch_all 调用里", ["group", "child"])],
)
sq.msg("caller", "group", "task.cancel()")
sq.self_msg("group", "在退出 async with 的 await 处\n收到 CancelledError")
sq.msg("group", "child", "TaskGroup 取消全部子任务")
sq.frag("par", "3 个正在请求的子任务", "child", "server", pad=150)
sq.self_msg("child", "在 await client.get 处\n收到 CancelledError")
sq.msg("child", "server", "httpx 关闭连接", kind="async")
sq.self_msg("child", "退出 async with semaphore，\n归还名额")
sq.els("3 个还在排队的子任务")
sq.self_msg("child", "在等名额的地方收到\nCancelledError，请求不会发出")
sq.end()
sq.msg("child", "group", "全部以「已取消」结束", kind="ret")
sq.self_msg("group", "TaskGroup 确认子任务都结束了，\n把 CancelledError 继续往外抛")
sq.msg("group", "caller", "await task 抛出 CancelledError", kind="ret")
bottom = sq.finish()

d.legend(
    60,
    bottom + 30,
    [("edge", "发起取消"), ("edge-open", "关闭连接"), ("edge-dashed", "结束后往回报告")],
)
FOOTER = "读图：自上而下是时间顺序。取消先传到最里面的 await，清理完再传回调用方。"
d.footer(60, bottom + 62, FOOTER)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
