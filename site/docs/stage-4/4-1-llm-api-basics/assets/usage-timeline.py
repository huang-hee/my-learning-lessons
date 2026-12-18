"""配图：串起请求前的窗口检查和流结束时的用量记录。

用 diagram-kit 的 drawio_kit 生成同名 .drawio 和 .png。
"""

import os

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=19, sub_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "usage-timeline")

d = Diagram(
    "一次流式请求怎样记用量", "预算检查发生在发送前，用量记录来自响应", scheme="macaron"
)

x, w, h = 110, 430, 90
budget = d.box(
    x, 130, w, h, "检查上下文窗口", "输入估算 + 输出预留 ≤ 窗口上限", role="lav"
)
request = d.box(
    x,
    270,
    w,
    h,
    "发送请求并读取文字片",
    "stream_options.include_usage = true",
    role="lav",
)
report = d.box(
    x, 410, w, h, "收到整次请求的用量片", "choices = []，读取 usage", role="key"
)
cost = d.box(x, 550, w, h, "写入一行用量和费用", "采用最后一份用量快照", role="mint")

d.edge(budget, request, src="B", dst="T")
d.edge(request, report, src="B", dst="T")
d.edge(report, cost, src="B", dst="T")

d.footer(60, 690, "读图：流结束时仍未收到用量，表中用量和费用都记为未知。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
