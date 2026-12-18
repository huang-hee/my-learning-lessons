"""配图：一个类型标注如何被静态检查器、解释器和校验库使用。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=28, node_size=21, sub_size=17)

name = Path(__file__).with_name("annotation-consumers")
diagram = Diagram("谁会用到类型标注", "开发时查代码，运行时执行代码或校验数据", scheme="macaron")

source = diagram.box(232, 104, 300, 78, "同一个标注", "value: int", role="lav")
checker = diagram.box(
    32, 247, 210, 105, "mypy", "静态检查调用\n指出 str 与 int 不匹配", role="mint"
)
interpreter = diagram.box(
    277, 247, 210, 105, "Python", "执行函数体\n调用时照常传入 str", role="ext"
)
validation = diagram.box(
    522, 247, 210, 105, "Pydantic", "读取模型字段标注\n按配置转换或拒绝输入", role="mint"
)

diagram.edge(source, checker, src="L", dst="T", dashed=True, points=[(137, 143)])
diagram.edge(source, interpreter, src="B", dst="T")
diagram.edge(source, validation, src="R", dst="T", points=[(627, 143)])
diagram.legend(32, 381, [("edge-dashed", "静态分析"), ("edge", "运行时处理")])
diagram.footer(32, 426, "读图：Pydantic 的校验来自模型，普通函数调用照常执行。", w=700)

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=diagram.scale_for(4000)
)
