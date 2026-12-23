from abc import ABC
from collections.abc import Callable


# region subclass_hook
class Tool:
    registry: dict[str, type["Tool"]] = {}

    def __init_subclass__(cls, *, name: str, **options: object) -> None:
        super().__init_subclass__(**options)
        if name in Tool.registry:
            raise TypeError(f"工具名 {name} 已经被 {Tool.registry[name].__name__} 占用")
        Tool.registry[name] = cls


class Search(Tool, name="search"):
    pass


print(Tool.registry)
try:

    class SearchAgain(Tool, name="search"):
        pass

except TypeError as error:
    print("定义类时报错：", error)
# endregion subclass_hook


# region decorator
handlers: dict[str, type] = {}


def handles[T](event: str) -> Callable[[type[T]], type[T]]:
    def register(cls: type[T]) -> type[T]:
        handlers[event] = cls
        return cls

    return register


@handles("done")
class SaveReply:
    pass


class SaveAndNotify(SaveReply):
    pass


print(handlers)
# endregion decorator


# region conflict
class Registering(type):
    pass


class Job(metaclass=Registering):
    pass


try:
    type("Report", (Job, ABC), {})
except TypeError as error:
    print(error)
# endregion conflict
