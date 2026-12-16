"""配图：流式界面的三层测试，各自测什么、哪些换成假的、本节的例子。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=13, edge_label_size=13, band_size=16)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "test-layers")

d = Diagram("流式界面的三层测试", "越往上越接近真实，也越慢、出错时越难定位", scheme="macaron")

X, W, LABEL_W = 40, 940, 170
COLS = [(X + LABEL_W + 20, 240), (X + LABEL_W + 275, 240), (X + LABEL_W + 530, 240)]
for (cx, cw), head in zip(COLS, ["测什么", "哪些是假的", "本节的例子"], strict=True):
    d.text(cx, 104, cw, 24, head, size=15, bold=True, align="center")

rows = [
    (
        "端到端",
        "Playwright",
        "peach",
        [
            ("整个页面", "真实 Chrome + 开发服务器"),
            ("只有模型是模拟的", "网络、渲染都是真的"),
            ("examples/e2e", "3 个场景，每个几百毫秒到几秒"),
        ],
    ),
    (
        "组件测试",
        "Vitest + jsdom",
        "lav",
        [
            ("ChatPage 和 Hook", "像用户一样输入、点按钮"),
            ("fetch 换成假服务", "浏览器换成 jsdom"),
            ("chat.test.tsx", "5 个组件测试，每个几十毫秒"),
        ],
    ),
    (
        "单元测试",
        "Vitest",
        "mint",
        [
            ("readEvents 一个函数", "输入什么、输出什么"),
            ("没有网络", "输入是手工切好的字节"),
            ("在每个字节处切开", "几十次调用也只要几毫秒"),
        ],
    ),
]
Y0, H, GAP = 136, 96, 16
for i, (label, sub, role, cells) in enumerate(rows):
    y = Y0 + i * (H + GAP)
    d.band(X, y, W, H, label, sub, label_w=LABEL_W)
    for (cx, cw), (title, detail) in zip(COLS, cells, strict=True):
        d.box(cx, y + 14, cw, H - 28, title, detail, role=role)

bottom = Y0 + len(rows) * (H + GAP)
d.legend(X, bottom + 8, [("peach", "真实环境"), ("lav", "部分换成假的"), ("mint", "只测一个函数")])
d.footer(X, bottom + 40, "读图：大部分行为放在组件测试里查，切包这类细节放进单元测试，端到端只留几条关键路径。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
