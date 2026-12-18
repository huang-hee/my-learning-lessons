"""with 语句：进入时调用 __enter__，离开时（正常结束或抛出异常）调用 __exit__。

运行：uv run python -m examples.with_using
"""

from contextlib import contextmanager, suppress


# region class
class Connection:
    def __enter__(self):
        print("  __enter__：打开连接")
        return self  # as 后面的变量拿到的是这个返回值

    def __exit__(self, exc_type, exc, traceback):
        print(f"  __exit__：关闭连接，收到的异常 {exc!r}")
        return False  # 返回假：异常照常往外抛


print("① 块里抛出异常")
try:
    with Connection() as conn:
        raise ValueError("查询失败")
except ValueError as error:
    print(f"  with 外面接到 {error!r}")
# endregion class


# region swallow
class Quiet(Connection):
    def __exit__(self, exc_type, exc, traceback):
        super().__exit__(exc_type, exc, traceback)
        return True  # 返回真：异常到此为止


print("② __exit__ 返回 True")
with Quiet():
    raise ValueError("查询失败")
print("  with 后面的代码照常执行，异常不见了")

print("③ suppress：明确只吞掉一种异常")
with suppress(FileNotFoundError):
    open("不存在的文件.txt")
print("  文件不存在，跳过")
# endregion swallow


# region generator
@contextmanager
def connection():
    print("  yield 之前：打开连接")
    try:
        yield "conn"  # yield 出去的值就是 as 后面的变量
    finally:
        print("  finally：关闭连接")  # 块里抛出的异常会在 yield 这一行抛出来


print("④ @contextmanager 写的上下文管理器")
try:
    with connection() as conn:
        raise ValueError("查询失败")
except ValueError as error:
    print(f"  with 外面接到 {error!r}")
# endregion generator
