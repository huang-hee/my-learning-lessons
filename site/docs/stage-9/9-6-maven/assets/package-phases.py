"""配图：执行 mvn package 时，依次经过哪些阶段，每个阶段运行哪个插件目标。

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
NAME = os.path.join(HERE, "package-phases")

d = Diagram("mvn package 实际做了什么", "左边是固定的阶段，右边是绑在阶段上的插件目标", scheme="macaron")

rows = [
    ("process-resources", "resources:resources", "把 src/main/resources 复制到 target/classes", "lav"),
    ("compile", "compiler:compile", "src/main/java 编译到 target/classes", "apricot"),
    ("process-test-resources", "resources:testResources", "把 src/test/resources 复制到 target/test-classes", "lav"),
    ("test-compile", "compiler:testCompile", "src/test/java 编译到 target/test-classes", "apricot"),
    ("test", "surefire:test", "运行测试，有失败就停在这里", "mint"),
    ("package", "jar:jar", "把 target/classes 打成 jar", "key"),
]
nodes = []
for i, (phase, goal, sub, role) in enumerate(rows):
    y = 116 + i * 94
    nodes.append(d.box(40, y, 240, 62, phase, role="ext"))
    extra = {"sub_color": d.t.bg} if role == "key" else {}
    target = d.box(390, y, 430, 62, goal, sub, role=role, **extra)
    d.edge(nodes[i], target, "运行", src="R", dst="L", dashed=True)
    if i:
        d.edge(nodes[i - 1], nodes[i], src="B", dst="T")

d.legend(40, 690, [("ext", "阶段"), ("lav", "复制资源"), ("apricot", "编译"), ("mint", "测试"), ("key", "打包")])
d.footer(40, 722, "读图：mvn test 走到第五行为止。没有绑定目标的阶段（如 validate）什么都不做，图里省略了。", w=800)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
