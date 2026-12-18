"""作用域只有函数一级，没有块级。运行：uv run python examples/scope.py"""

from collections.abc import Callable

# region block
for index in range(3):
    doubled = index * 2
print("循环结束后：index =", index, "，doubled =", doubled)

if len("abc") == 3:
    note = "在 if 里赋值"
print("if 外面也能读到：", note)
# endregion block

# region unbound
total = 0


def add_one() -> None:
    total = total + 1  # 函数里给 total 赋了值，它就成了局部变量


try:
    add_one()
except UnboundLocalError as error:
    print("UnboundLocalError：", error)
# endregion unbound


# region nonlocal
def make_counter() -> Callable[[], int]:
    count = 0

    def next_value() -> int:
        nonlocal count  # 声明：这里的 count 是外层函数的那个
        count += 1
        return count

    return next_value


counter = make_counter()
print("计数器：", counter(), counter(), counter())
# endregion nonlocal
