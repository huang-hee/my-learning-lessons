"""内存和异常：谁还拿着对象，谁来接住异常。"""

import asyncio
import gc
import sys
import tracemalloc
import weakref


class Report:
    def __init__(self) -> None:
        self.owner: object = None
        self.rows = bytearray(1_000_000)


# region cycle
def show_cycle() -> None:
    gc.disable()  # 演示用：不让回收器自己挑时候运行
    alone = Report()
    watch = weakref.ref(alone)
    del alone
    print("没有人引用了，马上回收：", watch() is None)

    left, right = Report(), Report()
    left.owner, right.owner = right, left  # 互相拿着
    watch = weakref.ref(left)
    del left, right
    print("互相引用，删掉名字以后还在：", watch() is not None)
    gc.collect()
    print("循环回收器跑过以后：", "没了" if watch() is None else "还在")
    gc.enable()


# endregion cycle


# region tracemalloc
CACHE: dict[str, bytes] = {}


def answer(question: str) -> int:
    CACHE[question] = bytes(10_000)  # 键是用户的原话，几乎不会重复，也从来不删
    return len(CACHE)


def show_growth() -> None:
    tracemalloc.start()
    before = tracemalloc.take_snapshot()
    for number in range(500):
        answer(f"第 {number} 个问题")
    growth = tracemalloc.take_snapshot().compare_to(before, "lineno")[0]
    tracemalloc.stop()
    line = growth.traceback[0]
    print(f"涨得最多的一行：第 {line.lineno} 行，多了 {growth.size_diff / 1e6:.1f} MB")


# endregion tracemalloc


# region lost
async def refresh_index() -> None:
    raise ConnectionError("索引服务连不上")


async def show_lost() -> None:
    loop = asyncio.get_running_loop()
    loop.set_exception_handler(lambda _, context: print("事件循环报告：", context["message"]))
    task = asyncio.create_task(refresh_index())
    await asyncio.sleep(0)
    print("任务已经失败，调用的人什么都不知道：", task.done())
    del task  # 任务对象被回收的时候，才有人发现异常没取过
    await asyncio.sleep(0)


# endregion lost


# region chain
def load_policy() -> str:
    try:
        return {"travel": "650 元"}["finance"]
    except KeyError as error:
        raise LookupError("没有 finance 库的制度") from error


def show_chain() -> None:
    try:
        load_policy()
    except LookupError as error:
        print(f"业务异常：{error}；原因：{error.__cause__!r}")


# endregion chain

if __name__ == "__main__":
    sys.stdout.reconfigure(line_buffering=True)  # type: ignore[union-attr]
    show_cycle()
    show_growth()
    asyncio.run(show_lost())
    show_chain()
