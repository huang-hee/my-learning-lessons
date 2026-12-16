"""配图：解析器怎样处理一行，以及什么时候派发事件（对照 HTML 标准「Interpreting an event stream」）。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=18, sub_size=15, edge_label_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "line-rules")

d = Diagram("一行文字怎么处理", "#processLine 的四个分支，和空行触发的派发", scheme="macaron")

X, W = 40, 250  # 主路径
RX, RW = 350, 330  # 判断「是」的结果
FULL = RX + RW - X  # 整行宽度

line = d.box(X + 35, 110, W - 70, 52, "一行", "换行符已去掉", role="peach", shape="pill")
blank = d.box(X, 196, W, 84, "空行？", role="apricot", shape="diamond")
comment = d.box(X, 326, W, 84, "以冒号开头？", role="apricot", shape="diamond")
colon = d.box(X, 456, W, 84, "含有冒号？", role="apricot", shape="diamond")
split = d.box(X, 586, W, 96, "拆成字段名和值", "名：第一个冒号之前\n值：冒号之后，\n去掉开头一个空格", role="lav")
dispatch = d.box(RX, 206, RW, 64, "派发事件", "五个步骤见最下方", role="key")
ignore = d.box(RX, 336, RW, 64, "忽略这一行", "注释，服务端常用作心跳", role="ext")
whole = d.box(RX, 466, RW, 64, "整行是字段名", "值为空字符串", role="lav")

d.edge(line, blank, src="B", dst="T")
d.edge(blank, comment, "否", src="B", dst="T")
d.edge(comment, colon, "否", src="B", dst="T")
d.edge(colon, split, "是", src="B", dst="T")
d.edge(blank, dispatch, "是", src="R", dst="L")
d.edge(comment, ignore, "是", src="R", dst="L")
d.edge(colon, whole, "否", src="R", dst="L")

FIELD_Y = 730
fields = d.box(
    X,
    FIELD_Y,
    FULL,
    164,
    "按字段名处理（逐字比较，区分大小写）",
    "event：event type 缓冲 = 值\n"
    "data：data 缓冲后面接上「值 + \\n」\n"
    "id：值里没有 NUL 才写进 id 缓冲\n"
    "retry：值全是 ASCII 数字才更新 retry\n"
    "其他字段：忽略",
    role="white",
    align="left",
    extra="spacingLeft=20;",
)
d.edge(split, fields, src="B", dst=(((X + W / 2) - X) / FULL, 0))
d.edge(whole, fields, src="B", dst=(((RX + RW / 2) - X) / FULL, 0))

STEPS_Y = FIELD_Y + 164 + 30
d.box(
    X,
    STEPS_Y,
    FULL,
    176,
    "派发事件的五步（规范原文的顺序）",
    "① lastEventId = id 缓冲；没有 data 也照做\n"
    "② data 缓冲为空：清空 event type 缓冲，结束\n"
    "③ 去掉 data 缓冲末尾的一个 \\n\n"
    "④ 交出事件：类型取 event type 缓冲，空则为 message\n"
    "⑤ 清空 data 和 event type 缓冲，id 缓冲留着",
    role="note",
    align="left",
    extra="spacingLeft=20;",
)

LEGEND_Y = STEPS_Y + 176 + 24
d.legend(X, LEGEND_Y, [("apricot", "判断"), ("lav", "处理"), ("ext", "忽略"), ("key", "派发")])
d.footer(X, LEGEND_Y + 30, "读图：从「一行」往下，第一个答「是」的判断决定这一行怎么处理。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
