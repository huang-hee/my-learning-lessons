from types import ModuleType

from lesson_kit import assert_equal


# 骨架用例：按课文的要求改写，docstring 第一行就是判题输出里的「要求」
def test_greet(greeting: ModuleType) -> None:
    """greet 返回带名字的问候语"""
    assert_equal(
        "greet 应该把名字放进问候语里",
        expected="你好，小明",
        actual=greeting.greet("小明"),
    )
    assert_equal(
        "换一个名字，问候语也要跟着变",
        expected="你好，小红",
        actual=greeting.greet("小红"),
    )
