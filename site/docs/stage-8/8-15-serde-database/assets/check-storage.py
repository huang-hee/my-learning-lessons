"""用 diagram-kit 绘制核对记录的保存路径，导出同名 draw.io 和 PNG。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=20, sub_size=16, edge_label_size=16)
diagram = Diagram("核对记录怎样写进 SQLite", "制度库、文档、版本和金额一起存进会话记录", scheme="macaron")

check = diagram.box(100, 120, 360, 70, "PolicyCheck", "Rust 内存里的核对结果", role="lav")
payload = diagram.box(100, 250, 360, 70, "JSON 字符串", "作为 payload 绑定到 SQL", role="mint", shape="para")
database = diagram.box(
    100, 380, 360, 90, "SQLite 文件", "session_checks 表中的一行", role="mint", shape="cyl"
)
diagram.edge(check, payload, "Serde 编码", src="B", dst="T")
diagram.edge(payload, database, "SQLx 写入", src="B", dst="T")
diagram.text(
    40, 510, 490, 26, "读图：表里的会话 ID 和序号指向一份核对结果。", size=15
)

base = Path(__file__).with_suffix("")
diagram.save(str(base.with_suffix(".drawio")))
diagram.export(
    str(base.with_suffix(".drawio")),
    str(base.with_suffix(".png")),
    scale=diagram.scale_for(4100),
)
