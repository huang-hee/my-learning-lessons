"""循环里创建的闭包：Python 记住的是变量，调用时才去读它的值。

运行：uv run python -m examples.late_binding
"""

from functools import partial

# region late
handlers = []
for name in ["搜索", "计算", "记笔记"]:
    handlers.append(lambda: f"调用工具：{name}")  # noqa: B023  故意演示：ruff 会报这一行

print([handler() for handler in handlers])
# endregion late


# region fix
def call_tool(name):
    return f"调用工具：{name}"


with_default = []
with_partial = []
for name in ["搜索", "计算", "记笔记"]:
    # 默认值在定义函数时求值一次，正好把这一轮的值存下来
    with_default.append(lambda name=name: f"调用工具：{name}")
    # partial 在创建时就把参数绑定好
    with_partial.append(partial(call_tool, name))

print([handler() for handler in with_default])
print([handler() for handler in with_partial])
# endregion fix
