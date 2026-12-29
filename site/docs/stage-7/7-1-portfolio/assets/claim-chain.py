"""配图：一条主张连着命令和代码，代码没了证据就要失败。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = LessonDiagram("一条主张，要能一路追到代码", "面试官每问一句「真的吗」，就往右走一格", scheme="macaron")
t = d.t
claim = d.box(40, 130, 230, 110, "主张", "慢客户端落后超过\n100 条就断开", role="peach")
cmd = d.box(390, 130, 250, 110, "验证命令", "node verify/\nslow-client.ts", role="lav")
code = d.box(760, 130, 230, 110, "实现它的代码", "src/relay.ts", role="mint")
out = d.box(390, 340, 250, 110, "真实输出", "落后超过 100 条的连接\n断开了 1 个", role="white")
page = d.box(40, 340, 230, 110, "离线材料", "docs/offline.html\n输出和代码指纹", role="apricot")
empty = d.box(760, 340, 230, 110, "把代码弄坏", "命令必须失败，\n否则它什么都没证明", role="bad")
d.edge(claim, cmd, "怎么证明", src="R", dst="L")
d.edge(cmd, code, "真的运行", src="R", dst="L")
d.edge(cmd, out, "打印", src="B", dst="T")
d.edge(out, page, "录下来", src="L", dst="R")
d.edge(code, empty, "反过来试", src="B", dst="T", dashed=True)
d.footer(40, 490, "读图：上面一排是当面演示，左下角是没有电脑、没有网络时用的。")
export(d, NAME)
