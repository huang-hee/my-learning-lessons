"""配图：#[derive(FieldNames)] 从标记流到生成代码的过程，以及两个包各做什么。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=15, edge_label_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "derive-pipeline")

d = Diagram("派生宏是编译时运行的一段程序", "读类型声明，交回要追加的代码", scheme="macaron")

d.group(40, 110, 330, 500, "编译 policy-macros", label_size=17)
d.group(410, 110, 330, 500, "field-names，已编译成动态库", label_size=17)

source = d.box(64, 160, 282, 84, "struct Policy { … }", "上面写着 #[derive(FieldNames)]", role="lav")
parse = d.box(434, 160, 282, 84, "parse_macro_input!", "syn 把标记流解析成 DeriveInput", role="mint")
expand = d.box(434, 304, 282, 84, "expand", "读出类型名、泛型、字段名", role="key")
good = d.box(434, 490, 282, 84, "quote!", "拼出 impl Policy { … }", role="mint")
bad = d.box(64, 304, 282, 84, "编译失败，指着类型名", "into_compile_error 生成的错误", role="bad")
result = d.box(64, 490, 282, 84, "原来的 struct + 新的 impl", "一起接受类型检查", role="lav")

d.edge(source, parse, src="R", dst="L")
d.edge(parse, expand, src="B", dst="T")
d.edge(expand, bad, src="L", dst="R")
d.edge(expand, good, src="B", dst="T", label="有具名字段")
d.edge(good, result, src="L", dst="R")
d.text(346, 318, 88, 24, "不支持", size=15, align="center")
d.text(346, 174, 88, 24, "标记流", size=15, align="center")
d.text(346, 504, 88, 24, "标记流", size=15, align="center")

d.footer(40, 630, "读图：派生宏改不了原来的结构体，只能在后面追加代码。标记流的类型是 TokenStream。", w=700)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
