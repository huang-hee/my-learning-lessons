"""实例属性查找流程。用 diagram-kit 生成同名 draw.io 和 PNG。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=17, sub_size=15, subtitle_size=15)

diagram = Diagram(
    "读取 note.title 时，谁先得到机会？",
    "先按类的继承顺序找到第一个同名类成员，再检查它的类型。",
    scheme="macaron",
)
left, right = 40, 380
width = 280
height = 66
data = diagram.box(
    left, 120, width, height, "类成员是可读的数据描述符？", "例如 property 或 Field", role="lav"
)
read = diagram.box(right, 120, 235, height, "调用描述符", "__get__(note, type(note))", role="mint")
instance = diagram.box(
    left, 235, width, height, "实例字典有 title？", "检查 note.__dict__", role="lav"
)
value = diagram.box(right, 235, 235, height, "返回实例字典里的值", role="mint")
member = diagram.box(
    left, 350, width, height, "找到同名类成员？", "例如函数或普通类属性", role="lav"
)
class_value = diagram.box(
    right, 350, 235, height, "返回类成员的读取结果", "有 __get__ 就调用它", role="mint"
)
missing = diagram.box(
    left, 465, width, height, "找不到属性", "若定义 __getattr__，由它兜底", role="bad"
)

for start, end in [(data, read), (instance, value), (member, class_value)]:
    diagram.edge(start, end, "是", src="R", dst="L")
for start, end in [(data, instance), (instance, member), (member, missing)]:
    diagram.edge(start, end, "否", src="B", dst="T")

diagram.text(
    40,
    565,
    560,
    30,
    "读图：property 优先于实例字典，普通方法可以被实例属性遮住。",
    size=14,
    color=diagram.t.muted,
)
output = Path(__file__).with_suffix("")
diagram.save(str(output.with_suffix(".drawio")))
diagram.export(
    str(output.with_suffix(".drawio")),
    str(output.with_suffix(".png")),
    scale=diagram.scale_for(4100),
)
