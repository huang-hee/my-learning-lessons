"""迭代器协议：next() 一次取一个，取完时抛出 StopIteration。

生成器 return 的值放在 StopIteration 里。

运行：uv run python -m examples.protocol
"""


# region manual
def countdown(n):
    while n > 0:
        yield n
        n -= 1
    return "发射"


steps = countdown(2)
print(next(steps))
print(next(steps))
try:
    next(steps)
except StopIteration as stop:
    print(f"StopIteration，value={stop.value!r}")

print(list(countdown(2)))  # for、list() 都接住 StopIteration 就停，看不到 return 的值
# endregion manual


# region yield-from
def launch():
    result = yield from countdown(2)  # 把 countdown 产出的值原样交出去，结束时拿到它 return 的值
    print(f"yield from 拿到 {result!r}")


print(list(launch()))
# endregion yield-from
