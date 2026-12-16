"""配图：bus.on('tool.*', handler) 的回调参数类型怎样一步步算出来
（与 examples/types/match.ts 的运行输出一致）。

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
NAME = os.path.join(HERE, "match-wildcard")

d = Diagram(
    "订阅的写法怎样变成回调参数的类型",
    "createBus<AgentEvent>() 上的 on(pattern, handler)",
    scheme="macaron",
)

X, W = 200, 480
call = d.box(X, 130, W, 56, "bus.on('tool.*', handler)", None, role="key")
infer = d.box(X, 226, W, 66, "① 推断 P", "实参是字面量，P = 'tool.*'", role="lav")
check = d.box(
    X,
    332,
    W,
    86,
    "② 检查 P extends Pattern<AgentEvent>",
    "7 个事件名 | Wildcard 算出的 'run.*' | 'message.*' | 'tool.*'\n'tool.*' 在其中，通过；'tools.*' 不在，报错",
    role="lav",
)
match = d.box(
    X + 90,
    470,
    W - 180,
    76,
    "③ Match<AgentEvent, P>",
    "P 是「前缀.*」的形状吗？",
    role="apricot",
    shape="diamond",
)
d.edge(call, infer, src="B", dst="T")
d.edge(infer, check, src="B", dst="T")
d.edge(check, match, src="B", dst="T")

LW = 340
wild = d.box(40, 600, LW, 72, "是：infer 取出前缀", "Prefix = 'tool'", role="mint")
pick = d.box(
    40,
    712,
    LW,
    86,
    "Extract 按 `tool.${string}` 挑选",
    "ToolRequested | ToolCompleted",
    role="mint",
)
name = d.box(500, 600, LW, 72, "否（如 'run.failed'）", "按事件名查 EventMap", role="peach")
found = d.box(500, 712, LW, 86, "EventMap<AgentEvent>['run.failed']", "RunFailed", role="peach")
d.edge(match, wild, "是", src="L", dst="T")
d.edge(match, name, "否", src="R", dst="T")
d.edge(wild, pick, src="B", dst="T")
d.edge(name, found, src="B", dst="T")

handler = d.box(40, 848, 800, 60, "④ 作为 handler 的参数类型", None, role="ok")
# 两个分支各自竖直落到结果卡片上，入口对准各自卡片的中线
d.edge(pick, handler, src="B", dst=((40 + LW / 2 - 40) / 800, 0))
d.edge(found, handler, src="B", dst=((500 + LW / 2 - 40) / 800, 0))

d.legend(
    40,
    940,
    [
        ("key", "调用"),
        ("lav", "推断与检查"),
        ("mint", "通配分支"),
        ("peach", "事件名分支"),
        ("ok", "结果"),
    ],
)
d.footer(40, 972, "读图：从上往下是编译器的推导顺序；菱形处按 P 的形状分成两路。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
