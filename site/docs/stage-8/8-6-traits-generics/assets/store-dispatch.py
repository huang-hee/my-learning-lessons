"""同一份制度读取接口的两种分发方式。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=26, sub_size=21)
diagram = Diagram(
    "调用哪一个 get 方法？",
    "两个存储后端都实现 PolicyStore",
    scheme="macaron",
)

diagram.group(40, 130, 620, 256, "静态分发", label_size=22)
static_call = diagram.box(
    70, 195, 560, 66, "read_static 接收具体类型", "编译时知道 S 是 MemoryStore 或 FileStore", role="lav",
)
static_target = diagram.box(
    70, 290, 560, 68, "选择该类型的 get", "针对用到的具体类型生成代码", role="key",
)
diagram.edge(static_call, static_target, src="B", dst="T")

diagram.group(40, 422, 620, 256, "动态分发", label_size=22)
dynamic_call = diagram.box(
    70, 487, 560, 66, "read_dynamic 接收 &dyn PolicyStore", "引用带着后端数据地址和方法表", role="lav",
)
dynamic_target = diagram.box(
    70, 582, 560, 68, "调用方法表里的 get", "运行时随传入的存储后端变化", role="key",
)
diagram.edge(dynamic_call, dynamic_target, src="B", dst="T")
diagram.footer(40, 715, "两条路径都按库、文档和版本读取制度。", w=620)

target = Path(__file__).with_suffix(".drawio")
diagram.save(str(target))
diagram.export(str(target), str(target.with_suffix(".png")), scale=diagram.scale_for(4100))
