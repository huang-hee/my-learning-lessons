"""几份有故障的 Desk，和一份换了写法、没有故障的，用来检验复查脚本。

都从参考答案改出来，和学习者自己的 desk.py 写成什么样无关。
"""

import asyncio
import importlib.util
import sys
from concurrent.futures import ThreadPoolExecutor
from types import MethodType
from typing import Any

from lesson_kit import import_target, lesson_dir

rank: Any = import_target("policies").rank


def reference_desk() -> Any:
    path = lesson_dir() / "solution" / "desk.py"
    spec = importlib.util.spec_from_file_location("reference_desk", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules["reference_desk"] = module
    spec.loader.exec_module(module)
    return module.Desk


Reference: Any = reference_desk()


class PooledDesk(Reference):  # type: ignore[misc]
    """没有故障的另一种写法：名额就是线程池里的线程，线程忙完了才接下一个。"""

    def __init__(self, *args: Any, slots: int = 2, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self.pool = ThreadPoolExecutor(max_workers=slots)

    async def readable(self, user: str) -> Any:
        return await asyncio.get_running_loop().run_in_executor(
            None, self.directory.libraries_of, user
        )

    async def ask_model(self, prompt: str) -> str:
        """这里没有写 async with self.slots，线程数就是名额。"""
        loop = asyncio.get_running_loop()
        answer: str = await loop.run_in_executor(self.pool, self.model.complete, prompt)
        return answer


class BlockingDesk(Reference):  # type: ignore[misc]
    async def readable(self, user: str) -> Any:
        return self.directory.libraries_of(user)


class EarlyReturnDesk(Reference):  # type: ignore[misc]
    async def ask_model(self, prompt: str) -> Any:
        async with self.slots:
            return await asyncio.to_thread(self.model.complete, prompt)


class ShieldedDesk(Reference):  # type: ignore[misc]
    async def ask_model(self, prompt: str) -> Any:
        async with self.slots:
            return await asyncio.shield(asyncio.to_thread(self.model.complete, prompt))


class CutFirstDesk(Reference):  # type: ignore[misc]
    def find(self, question: str, libraries: frozenset[str]) -> Any:
        top = rank(question, self.clauses)[: self.limit]
        return [clause for clause in top if clause.library in libraries]


def hidden(broken: Any, method: str) -> Any:
    """同一处故障，换上的函数只挂在实例上。类的源码和修好的一模一样，跑起来才看得出来。"""

    class HiddenDesk(Reference):  # type: ignore[misc]
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            super().__init__(*args, **kwargs)
            setattr(self, method, MethodType(getattr(broken, method), self))

    return HiddenDesk


SOUND: dict[str, Any] = {"修好的服务": Reference, "用线程池限额的服务": PooledDesk}
FAULTY: dict[str, dict[str, Any]] = {
    "loop_stays_free": {
        "查权限占住事件循环的服务": BlockingDesk,
        "查权限占住事件循环、写法不同的服务": hidden(BlockingDesk, "readable"),
    },
    "slot_follows_call": {
        "超时就把名额还掉的服务": EarlyReturnDesk,
        "只在调用外面套了 shield 的服务": ShieldedDesk,
        "超时就把名额还掉、写法不同的服务": hidden(EarlyReturnDesk, "ask_model"),
    },
    "scope_before_cut": {
        "先取前三名再过滤的服务": CutFirstDesk,
        "先取前三名再过滤、写法不同的服务": hidden(CutFirstDesk, "find"),
    },
}
