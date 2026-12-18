"""同一个脚本展示参考答案和学习者的代码。"""

import sys
from importlib import import_module
from pathlib import Path

sys.path.insert(0, str(Path.cwd()))
validation = import_module("validation")


# region models
class CreateNote(validation.Model):  # type: ignore[name-defined, misc]
    title = validation.Text(max_length=60)
    pinned = validation.Flag(default=False)
    tags = validation.Field(default=[])


class ShortNote(CreateNote):
    title = validation.Text(max_length=8)
    archived = validation.Flag(default=False)


# endregion models


def show_instances() -> None:
    print("① 字段和实例")
    first = CreateNote(title="草稿")
    second = CreateNote(title="发布清单")
    first.title = "周报"
    first.tags.append("工作")
    print(f"  从类读取 title 得到字段对象：{CreateNote.title is vars(CreateNote)['title']}")
    print(f"  第一条：{first.title!r}，标签 {first.tags}")
    print(f"  第二条：{second.title!r}，标签 {second.tags}")


# region errors
def show_errors() -> None:
    print("② 一次反馈多个输入错误")
    try:
        CreateNote(title="长" * 61, pinned=1, titel="笔误")
    except validation.ValidationError as error:
        print(f"  {error.errors}")
    else:
        print("  未拒绝输入")

    note = CreateNote(title="周报")
    try:
        note.pinned = "false"
    except validation.ValidationError as error:
        print(f"  赋值被拒绝：{error.errors}，pinned 仍为 {note.pinned}")
    else:
        print(f"  赋值未被拒绝，pinned 变成 {note.pinned!r}")


# endregion errors


def show_inheritance() -> None:
    print("③ 子类覆盖字段")
    print(f"  子类：{ShortNote(title='待办').to_dict()}")
    print(f"  父类：{CreateNote(title='一份稍微长一点的标题').to_dict()}")
    try:
        ShortNote(title="一份稍微长一点的标题")
    except validation.ValidationError as error:
        print(f"  子类拒绝同一标题：{error.errors}")
    else:
        print("  子类接受了长标题")


def main() -> None:
    for scene in (show_instances, show_errors, show_inheritance):
        try:
            scene()
        except Exception as error:
            print(f"  这一幕未完成：{type(error).__name__}，{error}")


if __name__ == "__main__":
    main()
