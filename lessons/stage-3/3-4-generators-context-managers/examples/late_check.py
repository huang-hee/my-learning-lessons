"""生成器函数的函数体要等第一次取值才执行，参数检查也跟着推迟了。

运行：uv run python -m examples.late_check
"""


# region late
def chunks(items, size):
    if size < 1:
        raise ValueError("size 至少是 1")
    for start in range(0, len(items), size):
        yield items[start : start + size]


result = chunks([1, 2, 3], 0)
print(f"调用 chunks(..., 0) 没有报错，拿到 {type(result).__name__}")
try:
    next(result)
except ValueError as error:
    print(f"第一次取值时才报错：{error}")
# endregion late
