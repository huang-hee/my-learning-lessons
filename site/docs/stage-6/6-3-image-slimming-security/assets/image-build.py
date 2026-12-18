"""构建上下文、构建阶段和运行镜像的关系。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=19, sub_size=15, edge_label_size=15)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "从构建输入到运行镜像",
    "观察 Docker 构建从哪里读文件，以及最后带走了哪些文件",
    scheme="macaron",
)

context = diagram.box(140, 130, 480, 70, "构建上下文 lab/", "允许服务源码、生成脚本和制度版本数据", role="ext")
diagram.group(40, 260, 680, 125, "构建阶段")
build = diagram.box(140, 295, 480, 70, "build 阶段", "用生成脚本和版本数据产出 policy.json", role="lav")
diagram.group(40, 445, 680, 125, "运行阶段")
runtime = diagram.box(140, 480, 480, 70, "slim 基底 + 应用文件", "独立的 FROM，仅放入 server.mjs 和 policy.json", role="key")
diagram.edge(context, build, "输入文件", src="B", dst="T")
diagram.edge(build, runtime, "只复制产物", src="B", dst="T")
diagram.footer(40, 615, "读图：从上到下追踪 policy.json。运行阶段另外从上下文复制服务源码。")

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=diagram.scale_for(4000))
