"""functools 里另外几个常用工具：partial、cache、singledispatch。

运行：uv run python -m examples.functools_tour
"""

import functools


# region partial
def send_event(channel, kind, payload):
    return f"[{channel}] {kind}: {payload}"


# 先填好第一个参数，类似 JS 的 sendEvent.bind(null, "audit")
to_audit = functools.partial(send_event, "audit")
print(to_audit("login", {"user": "u1"}))
# endregion partial


# region cache
@functools.cache  # 不限大小的缓存，等于 lru_cache(maxsize=None)
def load_prompt(name):
    print(f"  读取模板 {name}")
    return f"<{name} 的内容>"


load_prompt("summary")
load_prompt("summary")  # 第二次直接用缓存，不再打印「读取模板」
print(load_prompt.cache_info())
# endregion cache


# region singledispatch
@functools.singledispatch
def to_text(value):  # 没有专门处理的类型走这里
    return str(value)


@to_text.register
def _(value: bytes):
    return value.decode("utf-8")


@to_text.register
def _(value: list):
    return "、".join(to_text(item) for item in value)


print(to_text([b"\xe4\xbd\xa0\xe5\xa5\xbd", 42, "工具"]))
# endregion singledispatch
