"""类创建和实例创建的钩子。用 diagram-kit 生成同名 draw.io 和 PNG。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=17, sub_size=14, subtitle_size=15)

diagram = Diagram(
    "类和实例分两次创建",
    "先执行 class CreateNote(...)，之后才调用 CreateNote(...)。",
    scheme="macaron",
)
diagram.band(40, 112, 590, 458, "定义类", label_w=126)
diagram.band(40, 625, 590, 230, "创建实例", label_w=126)

x, w, h = 190, 405, 62
body = diagram.box(x, 130, w, h, "执行类体", "Text(...) 已创建，声明名暂存在类命名空间", role="lav")
new_class = diagram.box(
    x,
    230,
    w,
    h,
    "元类 __new__ 调用 type.__new__",
    "创建类对象，并在返回前运行下面两个钩子",
    role="key",
)
set_name = diagram.box(
    x, 330, w, h, "Field.__set_name__", "Python 把类和声明名交给字段", role="lav"
)
register = diagram.box(
    x, 430, w, h, "Model.__init_subclass__", "此时字段已有名字，可以收集字段", role="lav"
)
new_obj = diagram.box(x, 653, w, h, "CreateNote.__new__", "先创建实例", role="mint")
init_obj = diagram.box(x, 753, w, h, "CreateNote.__init__", "再用参数初始化这个实例", role="mint")
for start, end in [
    (body, new_class),
    (new_class, set_name),
    (set_name, register),
    (new_obj, init_obj),
]:
    diagram.edge(start, end, src="B", dst="T")
diagram.edge(register, new_obj, "类定义完成后调用", src="B", dst="T", dashed=True)

diagram.text(
    40,
    885,
    560,
    30,
    "读图：定义字段只在建类时发生，校验实例的初始值在建实例时发生。",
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
