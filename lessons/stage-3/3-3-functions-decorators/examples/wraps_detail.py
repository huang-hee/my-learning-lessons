"""functools.wraps 搬走了什么、没搬走什么。

运行：uv run python -m examples.wraps_detail
"""

import functools
import inspect


# region detail
def logged(func):
    @functools.wraps(func)
    def wrapper(*args, **kwargs):
        print("  进入 wrapper")
        return func(*args, **kwargs)

    return wrapper


def rename(session_id: str, title: str = "新会话") -> bool:
    """修改会话标题。"""
    return True


rename.route = "/sessions"  # 函数也是对象，可以挂自己的属性
decorated = logged(rename)

print("复制的属性：", functools.WRAPPER_ASSIGNMENTS)
print("合并的属性：", functools.WRAPPER_UPDATES, "->", decorated.route)
print("标注：", decorated.__annotations__)
print("签名：", inspect.signature(decorated))
print("不跟随 __wrapped__ 的签名：", inspect.signature(decorated, follow_wrapped=False))
print("自己的默认值：", decorated.__defaults__, "，原函数的：", rename.__defaults__)
print("函数体的名字：", decorated.__code__.co_name)
print("绕过包装：", decorated.__wrapped__("s1"))
try:
    decorated("s1", titel="周报")
except TypeError as error:
    print("传错参数：", type(error).__name__, error)
# endregion detail
