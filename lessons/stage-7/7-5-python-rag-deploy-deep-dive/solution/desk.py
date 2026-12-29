"""差旅制度问答的核心：查权限、找条款、请模型写回答。三处故障都在这个文件里。"""

import asyncio
import logging
from collections.abc import Sequence
from dataclasses import dataclass

from outside import Directory, Model
from policies import Clause, rank

log = logging.getLogger("desk")


@dataclass(frozen=True)
class Answer:
    text: str
    sources: tuple[Clause, ...] = ()  # 回答依据的条款，空的表示没有找到依据


class Desk:
    def __init__(
        self,
        directory: Directory,
        model: Model,
        clauses: Sequence[Clause],
        *,
        slots: int = 2,  # 合同约定最多同时调用模型两次
        limit: int = 3,  # 最多给模型几条条款
    ) -> None:
        self.directory = directory
        self.model = model
        self.clauses = clauses
        self.limit = limit
        self.slots = asyncio.Semaphore(slots)

    def health(self) -> dict[str, str]:
        return {"status": "ok"}

    async def answer(self, user: str, question: str) -> Answer:
        libraries = await self.readable(user)
        found = self.find(question, libraries)
        if not found:
            log.info("refused no evidence")
            return Answer("没有找到你能查看的依据")
        prompt = "\n".join([question, *(clause.text for clause in found)])
        return Answer(await self.ask_model(prompt), tuple(found))

    # region readable
    async def readable(self, user: str) -> frozenset[str]:
        """这个人能读哪几个知识库。"""
        return await asyncio.to_thread(self.directory.libraries_of, user)

    # endregion readable

    # region find
    def find(self, question: str, libraries: frozenset[str]) -> list[Clause]:
        """找出最相关的几条，只要这个人读得到的。"""
        allowed = [clause for clause in self.clauses if clause.library in libraries]
        ranked = rank(question, allowed)
        found = ranked[: self.limit]
        log.info("find allowed=%d matched=%d kept=%d", len(allowed), len(ranked), len(found))
        return found

    # endregion find

    # region ask-model
    async def ask_model(self, prompt: str) -> str:
        """请模型写回答，同时进行的不超过 slots 个。"""
        await self.slots.acquire()
        log.info("slot taken")
        call = asyncio.create_task(asyncio.to_thread(self.model.complete, prompt))
        call.add_done_callback(self.return_slot)
        return await asyncio.shield(call)

    def return_slot(self, call: asyncio.Task[str]) -> None:
        """模型那边真的结束了才还名额。等的人可能早就走了。"""
        self.slots.release()
        log.info("slot returned")
        if not call.cancelled():
            call.exception()  # 没人等的调用失败了，也算有人看过它的异常

    # endregion ask-model
