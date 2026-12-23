"""接上 4.5 的循环和 4.6 的压缩，聊几句之后看正文还在不在。请求本机的模拟模型。

chat、agent、state、desk 用 4.5 的，context、compact、store、tokens 用 4.6 的，
skill_ 开头的用这节课的。
"""

import asyncio
import sys
from collections.abc import Mapping, Sequence
from dataclasses import replace
from pathlib import Path

from use_solution import SKILLS  # isort: skip

STAGE = Path(__file__).resolve().parents[2]
sys.path[:0] = [
    str(STAGE / "4-5-stop-budget-recovery" / "solution"),
    str(STAGE / "4-6-context-engineering" / "solution"),
]

from agent import run_agent  # noqa: E402
from chat import ChatMessage, Choice, Model, chat_model  # noqa: E402
from compact import NOT_SUMMARIZED, drop_oldest, fit  # noqa: E402
from context import (  # noqa: E402
    Context,
    InputTooLarge,
    Protect,
    Window,
    append,
    nothing,
    size,
    to_messages,
)
from desk import JsonObject, Tool  # noqa: E402
from lesson_kit import start_mock_llm  # noqa: E402
from skill_catalog import Source, collect  # noqa: E402
from skill_session import SYSTEM, SkillSession, skill_block  # noqa: E402
from stand_in import decide, renumber, scenario  # noqa: E402
from state import Limits, Run, start_run  # noqa: E402
from store import Store  # noqa: E402
from tokens import count_message  # noqa: E402

WINDOW = Window(limit=1600, trigger=900, target=600, summary=200, keep=1)


# region skill-desk
class SkillDesk:
    """把 SkillSession 包成 4.5 的 ToolDesk。两个工具都不改外面的数据，所以算只读。"""

    tools: Mapping[str, Tool] = {"activate_skill": Tool("read"), "read_reference": Tool("read")}

    def __init__(self, session: SkillSession) -> None:
        self.session = session

    async def call(self, name: str, arguments: str, key: str) -> JsonObject:
        return self.session.execute(name, arguments)


# endregion skill-desk


async def summarize(material: str) -> str:
    return "用户在问去海州出差的餐费，已经告诉他每人每天最多 80 元。"


# region prepare
class Prepare:
    """传给 run_agent 的 prepare：压缩时跳过 Skill 正文，发出去之前再检查一遍。"""

    def __init__(self, session: SkillSession, window: Window = WINDOW) -> None:
        self.session, self.window, self.store = session, window, Store()
        self.context, self.taken = Context(SYSTEM), 1

    async def __call__(self, run: Run) -> list[ChatMessage]:
        self.context = append(self.context, run.messages[self.taken :])
        self.taken = len(run.messages)
        room, protect = 0, self.session.protects  # room 是给补回的正文留的位置
        while True:
            try:
                context = await self.compress(room, protect)
            except InputTooLarge:
                if protect is not nothing:  # 保护一条要留下整轮。放不下就不保护，改成补回
                    protect = nothing
                    continue
                context = self.smallest()
            sent = self.session.restore(to_messages(context))
            total = sum(map(count_message, sent))
            if total <= self.window.limit:
                self.context = context
                return sent
            needed = total - size(context, count_message)  # 这一次补回了多少
            if needed <= room:
                raise InputTooLarge(self.explain(total - self.window.limit))
            room, protect = needed, nothing

    # endregion prepare

    # region shrink
    async def compress(self, room: int, protect: Protect) -> Context:
        """压缩到留得出 room 的程度。"""
        limit = self.window.limit - room
        window = replace(
            self.window,
            limit=limit,
            trigger=min(self.window.trigger, limit),
            target=self.window.target - room,
        )
        context = replace(self.context, retry_at=0) if room else self.context
        return await fit(context, window, count_message, self.store, summarize, protect=protect)

    def smallest(self) -> Context:
        """能删的全部删掉，摘要也只留一句说明。这样还放不下，就是真的放不下。"""
        context, removed = drop_oldest(replace(self.context, summary=None), 0, count_message)
        gone = removed or self.context.summary
        return replace(context, summary=NOT_SUMMARIZED if gone else None)

    def explain(self, over: int) -> str:
        bodies = {
            name: count_message({"role": "user", "content": skill_block(skill)})
            for name, skill in self.session.active.items()
        }
        rows = sorted(bodies.items(), key=lambda row: -row[1])
        listed = "、".join(f"{name} {tokens}" for name, tokens in rows) or "没有加载过"
        return f"上限 {self.window.limit}，还差 {over} token。加载过的正文：{listed}"

    # endregion shrink


class Unprotected(SkillSession):
    """对照组：不保护，也不补回。"""

    def protects(self, message: ChatMessage) -> bool:
        return False

    def restore(self, messages: Sequence[ChatMessage]) -> list[ChatMessage]:
        return list(messages)


def choosing(ask: Model, session: SkillSession) -> Model:
    """代替模型做选择。"""

    async def model(messages: list[ChatMessage], max_output: int) -> Choice:
        order = scenario(decide(messages, session.definitions()))
        choice = await ask([*messages, {"role": "user", "content": order}], max_output)
        return renumber(choice, messages)

    return model


# region play
async def play(base_url: str, kind: type[SkillSession]) -> None:
    session = kind(collect([Source("用户", SKILLS, trusted=True)]))
    model = choosing(chat_model(base_url, definitions=session.definitions), session)
    prepare, history = Prepare(session), [SYSTEM]
    for text in ("去海州出差，餐费一天最多报多少？", "主办方不包餐。", "那住宿呢？"):
        run = start_run(session.user_message(text), history)
        await run_agent(
            run,
            model,
            SkillDesk(session),
            Limits(),
            definitions=session.definitions,
            prepare=prepare,
        )
        history = run.messages
        full, sent = sum(map(count_message, history)), size(prepare.context, count_message)
        print(f"  用户：{text}\n  回答：{run.answer or run.status}（历史 {full}，发出去 {sent}）")


# endregion play


if __name__ == "__main__":
    with start_mock_llm() as mock:
        for kind, title in ((Unprotected, "不保护正文"), (SkillSession, "保护正文")):
            print(title)
            asyncio.run(play(mock.base_url, kind))
