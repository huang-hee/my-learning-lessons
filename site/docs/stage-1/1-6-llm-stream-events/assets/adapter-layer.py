"""配图：各家模型接口的流经各自的适配层，变成同一套 ModelEvent，界面和服务只认这一套。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=14, edge_label_size=14, band_size=16)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "adapter-layer")

d = Diagram("换一家模型，只换适配层", "各家的流先变成同一套 ModelEvent，后面的代码只认它", scheme="macaron")

X, W = 40, 700
ROW_H = 110
LABEL_W = 130
COL = [X + LABEL_W + 20, X + LABEL_W + 20 + 280]  # 两家各占一列
CW = 250

rows = ["模型接口", "解析", "适配层", "统一事件", "使用方"]
ys = [110 + i * (ROW_H + 12) for i in range(len(rows))]
for label, y in zip(rows, ys, strict=True):
    d.band(X, y, W, ROW_H, label, label_w=LABEL_W)

def card(col, row, title, sub, role):
    return d.box(COL[col], ys[row] + 16, CW, ROW_H - 32, title, sub, role=role)

openai = card(0, 0, "Chat Completions", "只有 data 行，以 [DONE] 结束", "ext")
anthropic = card(1, 0, "Anthropic Messages", "以 message_stop 结束", "ext")
sse0 = card(0, 1, "readEvents", "1.4 写的解析器", "lav")
sse1 = card(1, 1, "readEvents", "同一个解析器", "lav")
ad0 = card(0, 2, "toModelEvents", "本节要写的", "key")
ad1 = card(1, 2, "fromAnthropic", "examples/anthropic.ts", "apricot")
unified = d.box(COL[0], ys[3] + 16, COL[1] + CW - COL[0], ROW_H - 32, "ModelEvent",
                "text.delta · tool_call.started / arguments / completed · finished · usage", role="mint")
users = d.box(COL[0], ys[4] + 16, COL[1] + CW - COL[0], ROW_H - 32, "对话界面、工具卡片、Agent 服务",
              "1.7、1.8、1.10、2.19", role="peach")

for a, b in ((openai, sse0), (anthropic, sse1), (sse0, ad0), (sse1, ad1)):
    d.edge(a, b, src="B", dst="T")
SPAN = COL[1] + CW - COL[0]
d.edge(ad0, unified, src="B", dst=((CW / 2) / SPAN, 0))
d.edge(ad1, unified, src="B", dst=((COL[1] - COL[0] + CW / 2) / SPAN, 0))
d.edge(unified, users, src="B", dst="T")

LEG_Y = ys[-1] + ROW_H + 20
d.legend(X, LEG_Y, [("ext", "外部格式"), ("key", "本节实现"), ("apricot", "对照示例"), ("mint", "统一事件")])
d.footer(X, LEG_Y + 30, "读图：自上而下是数据的流向；适配层以下的代码不知道上面是哪一家。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
