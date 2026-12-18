from functools import partial
from types import ModuleType

from lesson_kit import assert_equal, assert_raises, call_within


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


def test_class_access(validation: ModuleType) -> None:
    """从类上读取字段返回字段对象本身"""

    class Note(validation.Model):  # type: ignore[name-defined, misc]
        title = validation.Text(max_length=20)

    assert_equal(
        "访问 Note.title 时还没有实例，检查读取分支返回什么",
        expected=True,
        actual=Note.title is vars(Note)["title"],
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
        "修改一个实例的嵌套列表后再读已有实例和新实例，检查默认值是否逐实例复制",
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
        "从异常的 errors 中读取全部出错字段",
        expected={"title", "pinned", "summary", "archived", "label"},
        actual=set(error.errors),
    )


def test_unknown_keyword(validation: ModuleType) -> None:
    """构造时拒绝未知参数并指出参数名"""

    class Note(validation.Model):  # type: ignore[name-defined, misc]
        title = validation.Text(max_length=4)

    for values, names in (
        ({"title": "ok", "titel": "笔误"}, {"titel"}),
        ({"title": 42, "titel": "笔误"}, {"title", "titel"}),
        ({"title": 42, "self": "额外输入"}, {"title", "self"}),
    ):
        try:
            call_within(partial(Note, **values), seconds=2)
        except validation.ValidationError as error:
            actual: set[str] | str = set(error.errors)
        except TypeError:
            actual = "构造器在生成字段错误前抛出了 TypeError"
        else:
            actual = "构造成功，未报告未知字段"
        assert_equal(
            f"传入 {values!r} 后，未知字段应加到同一份错误字典。检查构造方法能否接收这些关键字",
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

    parent = Note(title="123456")
    child = LabeledNote(title="12")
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

    assert_equal(
        "Left 没有自己声明标题，沿方法解析顺序应先用 Right 的标题规则和默认值",
        expected={"title": "短", "pinned": False},
        actual=JoinedNote().to_dict(),
    )
