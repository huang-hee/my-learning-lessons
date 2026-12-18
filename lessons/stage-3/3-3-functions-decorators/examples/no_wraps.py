"""不用 functools.wraps 时，被装饰的函数丢掉了名字、说明和签名。

运行：uv run python -m examples.no_wraps
"""

import functools
import inspect


# region compare
def plain(func):
    def wrapper(*args, **kwargs):
        return func(*args, **kwargs)

    return wrapper


def wrapped(func):
    @functools.wraps(func)
    def wrapper(*args, **kwargs):
        return func(*args, **kwargs)

    return wrapper


for decorate in (plain, wrapped):

    @decorate
    def rename_session(session_id: str, title: str) -> bool:
        """修改会话标题。"""
        return True

    print(f"用 {decorate.__name__} 装饰：")
    print(f"  __name__  = {rename_session.__name__!r}")
    print(f"  __doc__   = {rename_session.__doc__!r}")
    print(f"  签名      = {inspect.signature(rename_session)}")
    original = getattr(rename_session, "__wrapped__", None)
    print(f"  __wrapped__ = {'（没有）' if original is None else original.__name__ + ' 原函数'}")
# endregion compare
