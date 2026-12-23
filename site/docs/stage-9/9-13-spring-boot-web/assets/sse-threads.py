"""配图：SseEmitter 的时序：请求线程先结束，发送线程逐片写，客户端断开后停止生成。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=14, edge_label_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "sse-threads")

d = Diagram("谁在等模型：请求线程和发送线程", "ReplyStreamer.stream 马上返回，emitter 接上连接以后，pump 在另一个线程里逐片发送", scheme="macaron")
s = d.seq(
    [
        ("c", "客户端", "浏览器", "peach"),
        ("r", "请求线程", "控制器", "lav"),
        ("p", "发送线程", "pump", "mint"),
        ("m", "模型", "TokenStream", "ext"),
    ],
    x0=50, y0=112, gap=176, head_w=132, head_h=58,
)
s.msg("c", "r", "POST /api/chat")
s.msg("r", "m", "open：连不上就返回 502")
s.msg("r", "c", "return emitter，响应保持打开", kind="ret")
s.msg("r", "p", "接上连接后开始 pump", kind="async")
s.note("r", "r", "请求线程处理完，去接别的请求", kind="soft", width=150)
s.frag("loop", "每一片", "c", "m", pad=60)
s.msg("p", "m", "next()：在这里等")
s.msg("m", "p", "一片文字", kind="ret")
s.msg("p", "c", "send(delta)：马上写出去")
s.end()
s.msg("c", "c", "关掉页面", number=False)
s.msg("p", "c", "send 写不出去，抛出 IOException", kind="fail")
s.msg("p", "m", "close()：停止生成")
y = s.finish()
# 生命线从文字后面穿过，给消息文字垫一层底色
for cell in d.cells:
    if cell.get("style", "").startswith("text;"):
        cell.set("style", cell.get("style") + f"labelBackgroundColor={d.t.bg};")
d.footer(40, y + 16, "读图：断开是在下一次写的时候才发现的。模型一直不出字，就要靠心跳去写。", w=640)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
