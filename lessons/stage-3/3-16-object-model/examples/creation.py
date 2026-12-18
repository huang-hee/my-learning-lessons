from typing import Self


# region hooks
class Field:
    def __set_name__(self, owner: type[object], name: str) -> None:
        print(f"__set_name__: {owner.__name__}.{name}")


class Model:
    def __init_subclass__(cls) -> None:
        super().__init_subclass__()
        print(f"__init_subclass__: {cls.__name__}")

    def __new__(cls) -> Self:
        print("实例 __new__")
        return super().__new__(cls)

    def __init__(self) -> None:
        print("实例 __init__")


class Trace(type):
    def __new__(
        mcls, name: str, bases: tuple[type[object], ...], namespace: dict[str, object]
    ) -> type:
        print("元类 __new__：进入")
        cls = super().__new__(mcls, name, bases, namespace)
        print("元类 __new__：返回")
        return cls


# endregion hooks


# region use
class CreateNote(Model, metaclass=Trace):
    print("类体：执行声明")
    title = Field()


print(f"类的类型：{type(CreateNote).__name__}")
print(f"函数的类型：{type(Model.__new__).__name__}")
CreateNote()
# endregion use
