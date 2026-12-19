"""绘制制度解析结果的借用来源。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=20, sub_size=16)

base = Path(__file__).with_suffix("")
diagram = Diagram(
    "解析结果从哪里借数据",
    "同一次调用接收两份字符串，只有制度标识供返回字段借用",
    scheme="macaron",
)

diagram.band(28, 112, 624, 160, "调用时", "", label_w=110)
record = diagram.box(
    150, 135, 294, 112, "制度标识 record", "travel/expense-policy@v2", role="key"
)
filter_value = diagram.box(
    460, 135, 170, 112, "筛选值 filter", "travel", role="ext"
)
diagram.band(28, 344, 624, 164, "返回后", "", label_w=110)
result = diagram.box(
    150, 365, 294, 122, "PolicyRef<'a>", "travel / expense-policy / v2\n三个字段仍指向标识文本", role="mint"
)
released = diagram.box(
    460, 365, 170, 122, "可以释放", "结果无需再访问\n筛选值", role="ext"
)
diagram.edge(record, result, src="B", dst="T", label="借出三个片段")
diagram.edge(filter_value, released, src="B", dst="T", label="只比较库名")
diagram.footer(28, 540, "读图：只要结果还要被读取，原始制度标识就要继续有效。")

diagram.save(str(base.with_suffix(".drawio")))
diagram.export(
    str(base.with_suffix(".drawio")),
    str(base.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
