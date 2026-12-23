# region classes
class Tool:
    def __init__(self, *, name: str) -> None:
        print("  Tool")
        self.name = name


class Timed(Tool):
    def __init__(self, *, timeout: float, **rest: str) -> None:
        print("  Timed")
        super().__init__(**rest)
        self.timeout = timeout


class Audited(Tool):
    def __init__(self, *, owner: str, **rest: str) -> None:
        print("  Audited")
        super().__init__(**rest)
        self.owner = owner


class SearchTool(Timed, Audited):
    pass


# endregion classes


# region diamond
print(" → ".join(cls.__name__ for cls in SearchTool.__mro__))
print("创建 SearchTool：")
SearchTool(name="search", timeout=3, owner="运营")
print("创建 Timed：")
Timed(name="ping", timeout=1)
# endregion diamond


# region by_name
class FixedParent(Tool):
    def __init__(self, *, timeout: float, **rest: str) -> None:
        print("  FixedParent")
        Tool.__init__(self, name=rest["name"])
        self.timeout = timeout


class BrokenTool(FixedParent, Audited):
    pass


print("创建 BrokenTool：")
broken = BrokenTool(name="search", timeout=3, owner="运营")
print("有 owner 吗：", hasattr(broken, "owner"))
# endregion by_name

# region conflict
try:
    type("Backwards", (Tool, Timed), {})
except TypeError as error:
    print(error)
# endregion conflict
