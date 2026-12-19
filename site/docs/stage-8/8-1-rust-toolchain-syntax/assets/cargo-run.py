"""从 Cargo 命令到差旅核对进程。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=24, sub_size=18, edge_label_size=16)
diagram = Diagram(
    "Cargo 如何启动核对工具",
    "cargo run 先确保构建产物就绪，再把参数交给程序",
    scheme="macaron",
)
diagram.group(40, 120, 620, 590, "构建和运行")
source = diagram.box(100, 175, 500, 78, "Cargo 读取项目", "Cargo.toml 和 src/ 下的源码", role="lav")
compile = diagram.box(100, 290, 500, 78, "rustc 编译", "源码和类型检查通过后生成本机程序", role="lav")
binary = diagram.box(100, 405, 500, 78, "expense-check", "默认生成到 target/debug/", role="key")
run = diagram.box(100, 520, 500, 78, "运行程序的 main", "接收 -- 后的参数，输出结果与退出码", role="lav")
for first, second in [(source, compile), (compile, binary), (binary, run)]:
    diagram.edge(first, second, src="B", dst="T")
diagram.sticky(
    100, 628, 500, 56,
    "如果产物已是最新，Cargo 可以直接复用。",
    role="note", size=18,
)
diagram.footer(40, 740, "读图：cargo build 在生成程序后结束，cargo run 会继续启动程序。")
target = Path(__file__).with_suffix(".drawio")
diagram.save(str(target))
diagram.export(str(target), str(target.with_suffix(".png")), scale=diagram.scale_for(4100))
