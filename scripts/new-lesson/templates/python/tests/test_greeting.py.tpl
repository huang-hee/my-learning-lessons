from types import ModuleType


# 骨架用例：按课文的要求改写，docstring 第一行就是判题输出里的「要求」
def test_greet(greeting: ModuleType) -> None:
    """greet 返回带名字的问候语"""
    assert greeting.greet("小明") == "你好，小明", "greet 应该把名字放进问候语里"
