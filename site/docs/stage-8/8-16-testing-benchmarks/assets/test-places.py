"""配图：三种测试各放在哪里、能访问什么。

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
NAME = os.path.join(HERE, "test-places")

d = Diagram("三种测试各在哪里，能碰到什么", "testing-tour 这个包，cargo test 依次运行三组", scheme="macaron")

d.group(40, 112, 400, 372)
d.text(64, 126, 340, 26, "src/lib.rs", size=17, bold=True)
d.text(64, 152, 340, 24, "编译成库 testing_tour", size=14, color=d.t.muted)
pub = d.box(84, 196, 332, 62, "公开函数", "total_limit、parse_nights", role="mint")
priv = d.box(84, 290, 332, 62, "私有函数", "strip_unit", role="apricot")
unit = d.box(84, 396, 332, 62, "mod tests", "单元测试，和被测代码同一个文件", role="soft")
d.edge(unit, priv, src="T", dst="B")
d.edge(unit, pub, src="L", dst="L")

doc = d.box(520, 156, 268, 76, "文档测试", "/// 里的示例代码", role="soft")
integ = d.box(520, 300, 268, 76, "集成测试", "tests/public_api.rs，单独的程序", role="soft")
d.edge(doc, pub, src="L", dst="R")
d.edge(integ, pub, src="L", dst="R")

d.legend(40, 506, [("mint", "谁都能用"), ("apricot", "只在库内可见"), ("soft", "测试")])
d.footer(40, 540, "读图：单元测试在库里面，公开的、私有的都能调用。另外两种在库外面，和别人用你的库时看到的一样。", w=748)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
