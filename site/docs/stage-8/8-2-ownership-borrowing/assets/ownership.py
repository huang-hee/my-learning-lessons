"""用 diagram-kit 生成所有权示意图。将其 scripts 目录加入 PYTHONPATH 后运行。"""

from pathlib import Path

from drawio_kit import Diagram

diagram = Diagram("移动和借用", "三行从相同的起点出发：identity 拥有一个 String", scheme="macaron")
rows = (
    ("移动", "let owner = identity", "owner 接手所有权", "原绑定不能再读"),
    ("共享借用", "let view = &identity", "view 可以读取", "可以同时有其他读者"),
    ("可变借用", "let editor = &mut identity", "editor 可以修改", "这段借用期间独占访问"),
)
for index, (label, assignment, effect, rule) in enumerate(rows):
    y = 106 + index * 105
    diagram.band(40, y, 550, 88, label, label_w=92)
    left = diagram.box(144, y + 12, 188, 64, assignment, role="white", size=14)
    right = diagram.box(398, y + 12, 180, 64, effect, rule, role="lav", size=15)
    diagram.edge(left, right, src="R", dst="L")

diagram.panel(40, 421, 550, "两种借用都保留原来的所有者", [
    "示例里的 view 最后一次使用后，可以接着用 editor 修改。"
])
name = Path(__file__).resolve().with_suffix("")
diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
