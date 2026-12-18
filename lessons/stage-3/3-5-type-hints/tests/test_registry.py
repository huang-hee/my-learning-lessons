"""运行工具注册表，确认加上标注之后行为仍然相同。"""

from inspect import signature
from types import ModuleType

from lesson_kit import assert_equal, assert_raises, call_within


def test_register_and_call(registry_module: ModuleType) -> None:
    """按名字调用已注册的工具，找不到名字时抛出 KeyError"""
    registry = call_within(registry_module.ToolRegistry, seconds=2)
    call_within(lambda: registry.register("upper", str.upper), seconds=2)
    assert_equal(
        "call 应把收到的文本传给该名字关联的工具并返回其结果",
        expected="HELLO",
        actual=call_within(lambda: registry.call("upper", "hello"), seconds=2),
    )
    assert_raises(
        KeyError,
        lambda: registry.call("missing", "hello"),
        note="没有注册 missing，call 应报告找不到这个名字",
        seconds=2,
    )


def test_cache(registry_module: ModuleType) -> None:
    """结果按工具名和输入分别缓存，同名工具替换后只清除它的旧结果"""

    def exercise() -> tuple[list[str], list[str]]:
        calls: list[str] = []

        def upper(text: str) -> str:
            calls.append(text)
            return text.upper()

        def mirror(text: str) -> str:
            calls.append(f"mirror:{text}")
            return text.swapcase()

        registry = registry_module.ToolRegistry()
        registry.register("upper", upper)
        registry.register("mirror", mirror)
        results = [
            registry.call("upper", ""),
            registry.call("upper", ""),
            registry.call("upper", "Ab"),
            registry.call("upper", "Ab"),
            registry.call("mirror", "Ab"),
        ]
        registry.register("upper", str.lower)
        results.extend([registry.call("upper", "Ab"), registry.call("mirror", "Ab")])
        return results, calls

    results, calls = call_within(exercise, seconds=2)
    assert_equal(
        "不同工具名、不同文本的结果各自独立，替换工具后应使用新结果",
        expected=["", "", "AB", "AB", "aB", "ab", "aB"],
        actual=results,
    )
    assert_equal(
        "空字符串也应缓存，替换 upper 时不能清掉 mirror 的缓存",
        expected=["", "Ab", "mirror:Ab"],
        actual=calls,
    )


def test_registered(registry_module: ModuleType) -> None:
    """装饰器把工具注册进去，并原样返回该函数"""

    def exercise() -> tuple[bool, str]:
        registry = registry_module.ToolRegistry()

        def surround(text: str, /, *, left: str = "[") -> str:
            return f"{left}{text}]"

        decorated = registry.registered("surround")(surround)
        return decorated is surround, registry.call("surround", "name")

    assert_equal(
        "registered(name) 应注册这个函数，并返回同一个函数对象",
        expected=(True, "[name]"),
        actual=call_within(exercise, seconds=2),
    )


def test_traced(registry_module: ModuleType) -> None:
    """traced 报告函数名、原样转发参数和结果，并保留函数元信息"""

    def exercise() -> tuple[tuple[int, int], list[str]]:
        reports: list[str] = []

        def scale(value: int, /, *, factor: int = 3) -> int:
            """按比例放大数值。"""
            return value * factor

        wrapped = registry_module.traced(scale, reports.append)
        assert_equal("创建包装函数时还没有调用它", expected=[], actual=reports)
        assert_equal(
            "检查包装后的函数名、文档字符串和 inspect.signature",
            expected=(scale.__name__, scale.__doc__, signature(scale)),
            actual=(wrapped.__name__, wrapped.__doc__, signature(wrapped)),
        )
        return (wrapped(2), wrapped(4, factor=5)), reports

    assert_equal(
        "包装层应把位置参数和关键字参数原样向内传，并把被包装函数的结果原样返回",
        expected=((6, 20), ["scale", "scale"]),
        actual=call_within(exercise, seconds=2),
    )
