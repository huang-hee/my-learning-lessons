"""绘制 Node 原生模块里一次制度查询的字节借用路径。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=22, sub_size=17)
diagram = Diagram(
    "Node 如何调用 Rust 制度查询",
    "Node 持有输入，Rust 查询自己的副本",
    scheme="macaron",
)

for y, title, subtitle in (
    (104, "Node", "持有内存"),
    (258, "FFI 边界", "复制字节"),
    (412, "安全 Rust", "处理制度"),
):
    diagram.band(40, y, 600, 108, title, subtitle, label_w=165)

caller = diagram.box(
    240, 118, 340, 80, "lookupLimit(bytes)", "传入 Uint8Array 视图", role="lav"
)
adapter = diagram.box(
    240, 272, 340, 80, "Node-API → lookup_raw", "验证视图，复制到 Rust 数组", role="key"
)
policy = diagram.box(
    240, 426, 340, 80, "lookup_limit", "验证 UTF-8，匹配制度键", role="mint"
)
diagram.edge(caller, adapter, "视图和长度", src="B", dst="T")
diagram.edge(adapter, policy, "只读切片", src="B", dst="T")

diagram.footer(40, 553, "从上往下读。原生调用返回一个金额或抛出 JavaScript 异常。")

path = Path(__file__).with_suffix(".drawio")
diagram.save(str(path))
diagram.export(str(path), str(path.with_suffix(".png")), scale=diagram.scale_for(4000))
