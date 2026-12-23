"""配图：从外面调用经过代理；目标对象里面自己调自己，绕过了代理。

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
NAME = os.path.join(HERE, "proxy-call")

d = Diagram("谁经过代理，谁绕过了代理", "ToolService 的 call 标了 @Audited", scheme="macaron")


def panel(y, h, title):
    d.group(30, y, 750, h, title, label_size=16)


panel(104, 176, "从外面调用 call：审计生效")
a = d.box(50, 172, 150, 64, "AgentRunner", "调用方", role="ext")
p = d.box(280, 150, 220, 108, "代理", "ToolService$$SpringCGLIB\n先进 AuditAspect.audit", role="key", sub_color=d.t.bg)
t = d.box(590, 172, 170, 64, "ToolService", "真正的对象", role="mint")
d.edge(a, p, "call", src="R", dst="L")
d.edge(p, t, "proceed", src="R", dst="L")

panel(304, 286, "从外面调用 callAll，它在里面调用 call：没有审计")
a2 = d.box(50, 372, 150, 64, "AgentRunner", "调用方", role="ext")
p2 = d.box(280, 350, 220, 108, "代理", "callAll 没有标注解\n直接转给真正的对象", role="key", sub_color=d.t.bg)
t2 = d.box(590, 372, 170, 64, "callAll", "ToolService 里", role="mint")
c2 = d.box(590, 500, 170, 64, "call", "同一个对象里", role="note")
d.edge(a2, p2, "callAll", src="R", dst="L")
d.edge(p2, t2, src="R", dst="L")
d.edge(t2, c2, src="B", dst="T")
d.text(690, 454, 86, 26, "this.call", size=14)
d.text(50, 490, 520, 84, "this 就是真正的对象，它不知道外面有代理。\n这次调用没有离开过 ToolService，切面没有机会执行。", size=15, bold=True)

d.text(30, 610, 750, 26, "读图：切面只在经过代理的那一下执行。解决办法是让调用从另一个 Bean 发出。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
