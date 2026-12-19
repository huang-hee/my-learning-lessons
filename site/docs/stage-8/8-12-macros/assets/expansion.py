"""从制度清单宏调用到类型检查与程序运行。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=26, sub_size=20, edge_label_size=16)
diagram = Diagram(
    "制度清单宏怎样展开",
    "规则匹配与代码生成在编译期发生",
    scheme="macaron",
)
diagram.group(40, 120, 620, 480, "编译期")
call = diagram.box(
    100, 175, 500, 78,
    "读取宏调用", 'policy_rows![("travel", "v2") => 650]',
    role="lav",
)
match = diagram.box(
    100, 285, 500, 78,
    "匹配输入模式", "捕获库、版本和限额三个表达式",
    role="lav",
)
expand = diagram.box(
    100, 395, 500, 78,
    "生成构造代码", 'vec![Policy::new("travel", "v2", 650)]',
    role="key",
)
check = diagram.box(
    100, 505, 500, 68,
    "检查展开后的代码", "Policy::new 要求限额为 u32",
    role="lav",
)
diagram.group(40, 635, 620, 150, "运行期")
run = diagram.box(
    100, 690, 500, 68,
    "执行构造代码", "求值并生成制度清单",
    role="lav",
)
for parent, child in [(call, match), (match, expand), (expand, check), (check, run)]:
    diagram.edge(parent, child, src="B", dst="T")
diagram.footer(40, 820, "读图：宏在编译期生成代码，生成的代码在运行期构造规则。")
target = Path(__file__).with_suffix(".drawio")
diagram.save(str(target))
diagram.export(str(target), str(target.with_suffix(".png")), scale=diagram.scale_for(4100))
