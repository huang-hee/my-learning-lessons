"""配图：一次对话请求经过的环节，以及每一段怎么中断、怎么出错。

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
NAME = os.path.join(HERE, "request-path")

d = Diagram(
    "一次请求经过哪些环节", "文字从模型流到页面的路线，以及每一段怎么被中断", scheme="macaron"
)

COL = [(40, 310), (460, 240), (800, 240)]  # 三列的左边和宽度
TOP = 120
d.group(COL[0][0], TOP, COL[0][1], 500, "浏览器")
d.group(COL[1][0], TOP, COL[1][1], 260, "开发服务器（Node）")
d.group(COL[2][0], TOP, COL[2][1], 260, "模型服务")

W = 220
hook = d.box(COL[0][0] + 45, 170, W, 66, "useChatStream", "fetch 发请求、读响应流", role="key")
proxy = d.box(COL[1][0] + 10, 170, W, 66, "/api/chat 代理", "补上模型名和密钥", role="peach")
model = d.box(COL[2][0] + 10, 170, W, 66, "模拟模型", "或真实的模型接口", role="ext")

d.edge(hook, proxy, "对话历史", src="RT", dst="LT")
d.edge(proxy, hook, "SSE 流", src="LB", dst="RB", dashed=True)
d.edge(proxy, model, "带密钥的请求", src="RT", dst="LT")
d.edge(model, proxy, "SSE 流", src="LB", dst="RB", dashed=True)

# 浏览器里，响应流到页面的几步
steps = [
    ("readEvents", "字节流切成一条条事件"),
    ("JSON.parse", "取出 delta.content"),
    ("appendToReply", "函数式更新追加文字"),
]
prev = hook
for i, (title, sub) in enumerate(steps):
    cur = d.box(COL[0][0] + 45, 270 + i * 80, W, 56, title, sub, role="lav")
    d.edge(prev, cur, src="B", dst="T")
    prev = cur

# 每一段的中断方式
notes = [
    "停止：abort() 让 fetch 或读取以 AbortError 结束；组件卸载时也中断",
    "浏览器断开后，代理中断发给模型的请求；模型断流时，代理也断开浏览器",
    "返回非 2xx：response.ok 为 false；没发 [DONE] 就断开：读取出错或流提前结束",
]
for i, ((x, w), text) in enumerate(zip(COL, notes, strict=True)):
    # 浏览器的便签放在流程下面，另外两列的便签紧贴在卡片下面
    d.sticky(x + 10, 506 if i == 0 else 266, w - 20, 92, text, role="note", size=13)

d.legend(
    40,
    650,
    [
        ("key", "本节要写的 Hook"),
        ("edge", "请求"),
        ("edge-dashed", "流式响应"),
        ("note", "怎么中断或出错"),
    ],
)
d.footer(40, 682, "读图：实线是请求方向，虚线是文字流回来的方向；便签写这一段怎么中断、怎么出错。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
