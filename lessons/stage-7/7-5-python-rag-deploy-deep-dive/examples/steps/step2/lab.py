"""复查用的实验台：权限目录和模型都能按住不放，要它什么时候答复，它就什么时候答复。

这个文件不用改。
"""

import asyncio
import time
from collections.abc import Callable, Sequence
from threading import Event, Lock
from typing import Self

from desk import Desk
from policies import CLAUSES, Clause


def on_event_loop() -> bool:
    """当前这行代码是不是跑在事件循环的线程里。"""
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return False
    return True


class Held:
    """一个同步调用。hold() 之后进来的都会停住，直到 release()。"""

    def __init__(self) -> None:
        self.started = 0  # 一共开始过几次
        self.running = 0  # 现在有几个没结束
        self._open = Event()
        self._open.set()
        self._lock = Lock()

    def hold(self) -> None:
        self._open.clear()

    def release(self) -> None:
        self._open.set()

    def _pass(self) -> None:
        with self._lock:
            self.started += 1
            self.running += 1
        try:
            # 占住了事件循环，就没有人能来 release()，只停 0.3 秒，免得永远卡住
            self._open.wait(0.3 if on_event_loop() else 30)
        finally:
            with self._lock:
                self.running -= 1


class HeldDirectory(Held):
    """lin 只能读差旅库，mei 还能读财务库。"""

    def libraries_of(self, user: str) -> frozenset[str]:
        self._pass()
        readable = {"lin": ["travel"], "mei": ["travel", "finance"]}
        return frozenset(readable.get(user, []))


class HeldModel(Held):
    """答复里带着它收到的全部条款，方便检查有没有不该给的。"""

    def __init__(self) -> None:
        super().__init__()
        self.error: Exception | None = None  # 设上以后，每次调用都抛出它

    def complete(self, prompt: str) -> str:
        self._pass()
        if self.error is not None:
            raise self.error
        return "依据：" + "；".join(prompt.splitlines()[1:])


class Lab:
    """用 async with 打开。desk 是被检查的服务，directory 和 model 是它连着的两个外部系统。"""

    def __init__(
        self,
        desk_class: Callable[..., Desk] = Desk,
        clauses: Sequence[Clause] = CLAUSES,
    ) -> None:
        self.directory = HeldDirectory()
        self.model = HeldModel()
        self.desk = desk_class(self.directory, self.model, clauses)
        self._tasks: list[asyncio.Task[object]] = []

    def ask(self, user: str = "mei", question: str = "北京住宿标准") -> asyncio.Task[object]:
        """在后台提一个问题。返回的任务可以 cancel()，等于提问的人等到超时走了。"""
        task: asyncio.Task[object] = asyncio.create_task(self.desk.answer(user, question))
        self._tasks.append(task)
        return task

    async def until(self, ready: Callable[[], bool], what: str, seconds: float = 5) -> None:
        """等到 ready() 为真；等不到就报 what。"""
        deadline = time.monotonic() + seconds
        while not ready():
            assert time.monotonic() < deadline, f"等了 {seconds:g} 秒，没有等到：{what}"
            await asyncio.sleep(0.01)

    async def settle(self) -> None:
        """留一点时间，让已经能往下走的都走完。用来确认某件事没有发生。"""
        await asyncio.sleep(0.3)

    async def __aenter__(self) -> Self:
        return self

    async def __aexit__(self, *_: object) -> None:
        self.directory.release()
        self.model.release()
        for task in self._tasks:
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)
