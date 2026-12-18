"""装饰器在定义函数时执行一次，包装函数在每次调用时执行。

运行：uv run python -m examples.when_runs
"""


# region plain
def log_calls(func):
    print(f"  log_calls({func.__name__})：定义时执行，只执行这一次")

    def wrapper(*args, **kwargs):
        print(f"  wrapper：每次调用都执行，参数 {args}")
        return func(*args, **kwargs)

    return wrapper


print("① 定义 count_tokens")


@log_calls  # 等价于在函数定义后面写 count_tokens = log_calls(count_tokens)
def count_tokens(text):
    return len(text.split())


print("② 调用两次")
print(f"  结果 {count_tokens('a b c')}")
print(f"  结果 {count_tokens('a b')}")
# endregion plain


# region layered
def retry_like(times):
    print(f"  第一层 retry_like(times={times})：拿到参数，返回装饰器")

    def decorate(func):
        print(f"  第二层 decorate({func.__name__})：拿到函数，返回包装函数")

        def wrapper(*args, **kwargs):
            print(f"  第三层 wrapper{args}：每次调用都执行，能读到 times={times} 和 func")
            return func(*args, **kwargs)

        return wrapper

    return decorate


print("③ 定义 load：@ 后面的 retry_like(times=3) 先被调用")


@retry_like(times=3)  # 等价于 load = retry_like(times=3)(load)
def load(session_id):
    return f"会话 {session_id}"


print("④ 调用两次")
load("s1")
load("s2")
# endregion layered
