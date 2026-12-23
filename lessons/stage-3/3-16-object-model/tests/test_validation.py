import gc
import weakref
from functools import partial
from types import ModuleType

from lesson_kit import assert_equal, assert_no_raise, assert_raises, call_within


def test_instance_isolation(validation: ModuleType) -> None:
    """给一个实例赋值不会改动另一个实例"""

    class Note(validation.Model):  # type: ignore[name-defined, misc]
        title = validation.Text(max_length=20)

    first = Note(title="甲")
    second = Note(title="乙")
    first.title = "新标题"
    assert_equal(
        "分别创建两个实例再修改第一个，检查值是否存在各自的实例上",
        expected=("新标题", "乙"),
        actual=(first.title, second.title),
    )

    class Attachment:
        pass

    class Mail(validation.Model):  # type: ignore[name-defined, misc]
        file = validation.Field()

    mail = Mail(file=Attachment())
    alive = weakref.ref(mail.file)
    del mail
    gc.collect()
    released = "实例删掉以后，它的值也被回收"
    assert_equal(
        "把一个对象存进实例的字段，再删掉这个实例。值应当跟着实例走，"
        "存在字段对象上、用 id(instance) 作键会一直留着",
        expected=released,
        actual=released if alive() is None else "实例已经删掉，它的值还留在内存里",
    )


def test_class_access(validation: ModuleType) -> None:
    """从类上读取字段返回字段对象本身"""

    class Note(validation.Model):  # type: ignore[name-defined, misc]
        title = validation.Text(max_length=20)

    declared = "Note.title 返回声明时的字段对象"
    value = Note.title
    assert_equal(
        "访问 Note.title 时还没有实例，检查 __get__ 在 instance 是 None 时返回什么",
        expected=declared,
        actual=declared if value is vars(Note)["title"] else f"Note.title 返回了 {value!r}",
    )


def test_assignment(validation: ModuleType) -> None:
    """给字段赋非法值会指出字段并保留旧值"""

    class Note(validation.Model):  # type: ignore[name-defined, misc]
        title = validation.Text(max_length=4)
        pinned = validation.Flag(default=True)

    note = Note(title="1234", pinned=False)
    for name, value in (("title", "12345"), ("title", 1234), ("pinned", 1)):
        previous = getattr(note, name)
        error = assert_raises(
            validation.ValidationError,
            partial(setattr, note, name, value),
            note=f"给 {name} 赋值 {value!r} 时检查规则",
            seconds=2,
        )
        assert_equal(
            "赋值的错误应指出正在写哪一个字段",
            expected={name},
            actual=set(error.errors),
        )
        assert_equal(
            f"给 {name} 赋的值被拒绝后，重新读取应得到刚才的旧值",
            expected=previous,
            actual=getattr(note, name),
        )


def test_export(validation: ModuleType) -> None:
    """to_dict 按声明顺序导出字段并填入省略的默认值"""

    class Visit(validation.Model):  # type: ignore[name-defined, misc]
        title = validation.Text(max_length=20, default="默认标题")
        pinned = validation.Flag(default=True)
        summary = validation.Text(max_length=30, default="摘要")
        archived = validation.Flag(default=False)
        metadata = validation.Field(default=None)

    visit = Visit(summary="概况", pinned=False, title="")
    visit.temporary = 99
    exported = call_within(visit.to_dict, seconds=2)
    assert_equal(
        "打乱传参顺序，显式传空标题和 False，省略有默认值的字段，并再加一个临时属性",
        expected=[
            ("title", ""),
            ("pinned", False),
            ("summary", "概况"),
            ("archived", False),
            ("metadata", None),
        ],
        actual=list(exported.items()),
    )


def test_mutable_default(validation: ModuleType) -> None:
    """每个实例独立拥有可变默认值"""

    class Note(validation.Model):  # type: ignore[name-defined, misc]
        data = validation.Field(default={"labels": []})

    first = Note()
    second = Note()
    first.data["labels"].append("甲")
    third = Note()
    assert_equal(
        "只给第一个实例的 data['labels'] 加了一项，已有的和后来新建的实例都不该看到它。"
        "默认值里嵌套的列表也要逐个实例复制",
        expected=({"labels": ["甲"]}, {"labels": []}, {"labels": []}),
        actual=(first.data, second.data, third.data),
    )


def test_all_field_errors(validation: ModuleType) -> None:
    """构造时一次报出全部无效和缺失字段"""

    class Note(validation.Model):  # type: ignore[name-defined, misc]
        title = validation.Text(max_length=4)
        pinned = validation.Flag()
        summary = validation.Text(max_length=10)
        archived = validation.Flag(default="false")
        label = validation.Text(max_length=10, default=42)

    error = assert_raises(
        validation.ValidationError,
        lambda: Note(title="12345", pinned="false"),
        note="传错 title 和 pinned，漏传必填的 summary，也省略默认值无效的 archived 和 label",
        seconds=2,
    )
    assert_equal(
        "errors 要列出全部有问题的字段：title 和 pinned 传错，summary 漏传，"
        "archived 和 label 的默认值不符合自己的规则",
        expected=["archived", "label", "pinned", "summary", "title"],
        actual=sorted(error.errors),
    )


def test_unknown_keyword(validation: ModuleType) -> None:
    """构造时拒绝未知参数并指出参数名"""

    class Note(validation.Model):  # type: ignore[name-defined, misc]
        title = validation.Text(max_length=4)

    for values, names, note in (
        ({"title": "ok", "titel": "笔误"}, ["titel"], "titel 不是声明过的字段，应当报告"),
        (
            {"title": 42, "titel": "笔误"},
            ["titel", "title"],
            "值不对的字段和没声明的字段要放进同一份错误字典",
        ),
        (
            {"title": 42, "self": "额外输入"},
            ["self", "title"],
            "调用方传了名叫 self 的关键字，__init__ 自己的 self 要写成只能按位置传",
        ),
    ):
        try:
            call_within(partial(Note, **values), seconds=2)
        except validation.ValidationError as error:
            actual: list[str] | str = sorted(error.errors)
        except TypeError as error:
            actual = f"还没生成字段错误就抛出了 TypeError：{error}"
        else:
            actual = "构造成功，没有报告任何字段"
        assert_equal(
            f"用 {values!r} 创建实例：{note}",
            expected=names,
            actual=actual,
        )


def test_subclass(validation: ModuleType) -> None:
    """子类可加字段并覆盖规则，父类保持原样"""

    class Note(validation.Model):  # type: ignore[name-defined, misc]
        title = validation.Text(max_length=6, default="默认标题")
        pinned = validation.Flag(default=False)

    class ShortNote(Note):
        title = validation.Text(max_length=2)
        archived = validation.Flag(default=True)

    class LabeledNote(ShortNote):
        label = validation.Text(max_length=10, default="新")

    parent = assert_no_raise(
        lambda: Note(title="123456"),
        note="父类的 title 最多 6 个字符，子类把它改成 2 个，不能影响父类",
        seconds=2,
    )
    child = assert_no_raise(
        lambda: LabeledNote(title="12"),
        note="两级子类继承并覆盖字段后，用合法的标题创建实例",
        seconds=2,
    )
    assert_equal(
        "查看父类和两级子类的输出，覆盖字段应留在原位，新增字段应排在后面",
        expected=(
            [("title", "123456"), ("pinned", False)],
            [("title", "12"), ("pinned", False), ("archived", True), ("label", "新")],
        ),
        actual=(list(parent.to_dict().items()), list(child.to_dict().items())),
    )
    error = assert_raises(
        validation.ValidationError,
        lambda: LabeledNote(title="123456"),
        note="用父类接受但子类拒绝的标题，检查子类是否真的应用覆盖后的规则",
        seconds=2,
    )
    assert_equal("覆盖后的规则应报标题过长", expected={"title"}, actual=set(error.errors))

    class FixedNote(Note):
        title = "固定标题"

    fixed = FixedNote()
    assert_equal(
        "子类用普通属性遮蔽标题字段时，点访问应读到该属性，导出时应省略它",
        expected=("固定标题", {"pinned": False}),
        actual=(fixed.title, fixed.to_dict()),
    )

    class Left(Note):
        pass

    class Right(Note):
        title = validation.Text(max_length=2, default="短")

    class JoinedNote(Left, Right):
        pass

    joined = assert_no_raise(
        JoinedNote,
        note="JoinedNote 的 MRO 是 Left、Right、Note。Left 没有自己声明 title，"
        "规则和默认值都应取自 Right，不能一个来自 Note、一个来自 Right",
        seconds=2,
    )
    assert_equal(
        "Left 没有自己声明 title，沿 MRO 往后找，应先用 Right 的规则和默认值",
        expected={"title": "短", "pinned": False},
        actual=joined.to_dict(),
    )
