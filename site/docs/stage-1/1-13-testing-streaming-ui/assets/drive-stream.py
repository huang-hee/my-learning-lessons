"""配图：组件测试里谁推着流往前走：测试让假服务发一片，再等页面变成期望的样子。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=13, edge_label_size=13)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "drive-stream")

d = Diagram("一片文字是怎么被测试「放」出来的", "测试同时扮演用户和服务端，每一步都等页面跟上再走下一步", scheme="macaron")
sq = d.seq(
    [
        ("t", "测试代码", "chat.test.tsx", "key"),
        ("s", "假服务", "替换了 fetch", "apricot"),
        ("h", "useChatStream", "读流、改 state", "lav"),
        ("p", "页面", "jsdom 里的 DOM", "mint"),
    ],
    x0=60,
    y0=120,
    gap=250,
    head_w=190,
)
sq.msg("t", "p", "user.click(发送)")
sq.msg("p", "h", "send()")
sq.msg("h", "s", "fetch：请求被拦下，先挂着")
sq.msg("t", "s", "request.open() 和 text('我是')")
sq.msg("s", "h", "流里多了一片", kind="async")
sq.msg("h", "p", "setMessages → 重新渲染")
sq.msg("t", "p", "waitFor：反复看，直到出现「我是」")
sq.note("t", "p", "下一片什么时候来由测试决定：不用 sleep，也不用猜要等多久")
sq.msg("t", "s", "request.done()")
bottom = sq.finish()

d.legend(60, bottom + 30, [("edge", "调用"), ("edge-open", "异步到达"), ("note", "说明")])
d.footer(60, bottom + 62, "读图：自上而下是时间顺序；测试先动假服务，再等页面变化，两步交替推进。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
