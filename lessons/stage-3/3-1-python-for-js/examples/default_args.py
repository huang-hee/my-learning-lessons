"""默认参数在定义函数时求值一次。运行：uv run python examples/default_args.py"""


# region define
def make_default() -> list[str]:
    print("  （创建默认的列表）")
    return []


print("定义 remember 之前")


def remember(item: str, seen: list[str] = make_default()) -> list[str]:
    seen.append(item)
    return seen


print("定义 remember 之后")
# endregion define

# region call
first = remember("a")
second = remember("b")
print("第一次：", first)
print("第二次：", second)
print("是同一个列表：", first is second)
# endregion call


# region fix
def remember_fixed(item: str, seen: list[str] | None = None) -> list[str]:
    if seen is None:
        seen = []
    seen.append(item)
    return seen


print("改用 None 之后：", remember_fixed("a"), remember_fixed("b"))
# endregion fix
