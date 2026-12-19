"""绘制 Cargo 工作区和 crate 边界，依赖 diagram-kit 的 drawio_kit。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(
    title_size=28,
    subtitle_size=16,
    node_size=18,
    sub_size=15,
    band_size=17,
    edge_label_size=15,
)

output = Path(__file__).resolve().with_suffix("")
diagram = Diagram(
    "制度库与命令行包",
    "Cargo 工作区内的调用路径",
    scheme="macaron",
)
diagram.group(
    40, 105, 612, 355, "Cargo 工作区", dashed=True, label_size=18
)

diagram.band(55, 150, 582, 110, "expense-cli\n根包", label_w=115)
main = diagram.box(191, 169, 166, 72, "main.rs", "二进制 crate", role="lav")
root_lib = diagram.box(463, 169, 154, 72, "lib.rs", "库 crate", role="lav")

diagram.band(55, 319, 582, 110, "policy-core\n成员包", label_w=115)
fixtures = diagram.box(182, 338, 120, 72, "fixtures", "内部模块", role="mint")
policy = diagram.box(322, 338, 120, 72, "policy", "内部模块", role="mint")
core_lib = diagram.box(463, 338, 154, 72, "lib.rs", "库 crate 入口", role="lav")

diagram.edge(main, root_lib, "调用查询", src=(1, 0.5), dst=(0, 0.5))
diagram.edge(root_lib, core_lib, "路径依赖", src=(0.5, 1), dst=(0.5, 0))
diagram.edge(core_lib, policy, src=(0, 0.5), dst=(1, 0.5))
diagram.edge(policy, fixtures, src=(0, 0.5), dst=(1, 0.5))

diagram.legend(40, 484, [("lav", "crate 根文件"), ("mint", "模块"), ("edge", "调用或转出")])
diagram.text(
    40, 515, 612, 30, "成员包通过 lib.rs 导出查询函数，内部模块留在库内。",
    size=16, color=diagram.t.muted
)

diagram.save(str(output.with_suffix(".drawio")))
diagram.export(
    str(output.with_suffix(".drawio")),
    str(output.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
