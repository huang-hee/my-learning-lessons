"""同一个任务，单 Agent 加工具，和调研写作分开，各要花多少。请求本机的模拟模型。"""

import asyncio
import json
import time
from collections.abc import Awaitable, Callable

import use_solution  # noqa: F401
from lesson_kit import start_mock_llm
from workflow import Evidence, EvidenceSet, Request, Source, check_draft, run_workflow

from agents import CORPUS, OFFLINE
from real_agents import CUES, TEXT, TEXTS, make_researcher, make_writer, search
from roles import ChatMessage, Cue, JsonObject, Role, Studio, Tool, call, run_role, say

DELAY = 0.2  # 每次请求模型多等这么久
TOPIC = "差旅报销"


# region single
async def single(studio: Studio) -> EvidenceSet:
    """一个 Agent，三个工具：查手册、查问答、交稿。"""
    table: dict[str, Evidence] = {}
    chosen: list[str] = []

    def searcher(source: Source) -> Tool:
        async def run(topic: str) -> JsonObject:
            for text in (await search(topic, source))["passages"]:
                table[f"E{len(table) + 1}"] = Evidence(source, text)
            return {id_: item.text for id_, item in table.items() if item.source == source}

        return Tool(f"按主题查 {source}，返回原文。", {"topic": TEXT}, run)

    async def submit(ids: list[str]) -> JsonObject:
        chosen[:] = ids
        return {"accepted": len(ids)}

    role = Role(
        name="assistant",
        instructions=(
            "你负责查资料并写稿。先查手册和问答，再从查到的条目里挑选、排序，"
            "用 submit_draft 交编号。每个来源至少留一条。不要总结，不要给建议。"
        ),
        tools={
            "search_handbook": searcher("handbook"),
            "search_faq": searcher("faq"),
            "submit_draft": Tool("交稿。ids 是条目编号。", {"ids": TEXTS}, submit),
        },
    )
    await run_role(role, f"主题：{TOPIC}\n写法：对照", studio)
    return check_draft(tuple(table[id_] for id_ in chosen), tuple(table.values()))


# endregion single


async def multi(studio: Studio) -> EvidenceSet:
    request = Request(TOPIC, "compare")
    return (await run_workflow(request, make_researcher(studio), make_writer(studio))).items


def at_once(messages: list[ChatMessage]) -> str:
    """单 Agent 的剧本：一次要两份资料。"""
    results = [json.loads(m["content"] or "{}") for m in messages if m["role"] == "tool"]
    if not results:
        return call(("search_handbook", {"topic": TOPIC}), ("search_faq", {"topic": TOPIC}))
    if "accepted" in results[-1]:
        return say("交稿了。")
    return call(("submit_draft", {"ids": [i for r in results for i in r if i != "error"]}))


def one_by_one(messages: list[ChatMessage]) -> str:
    """单 Agent 的另一种剧本：看完一份再要下一份。"""
    done = sum(message["role"] == "tool" for message in messages)
    if done < 2:
        return call((("search_handbook", "search_faq")[done], {"topic": TOPIC}))
    return at_once(messages)


# region measure
type Way = Callable[[Studio], Awaitable[EvidenceSet]]


async def measure(title: str, base_url: str, way: Way, cue: Cue = at_once) -> None:
    studio = Studio(base_url, {**CUES, "assistant": cue}, delay=DELAY)
    started = time.perf_counter()
    try:
        items = await way(studio)
        outcome = f"交付 {len(items)} 条，来自 {'、'.join(dict.fromkeys(i.source for i in items))}"
    except* Exception as group:
        outcome = "报错：" + "；".join(str(error) for error in group.exceptions)
    seconds = time.perf_counter() - started
    meter = studio.meter
    print(f"  {title}：请求 {meter.requests} 次，输入 {meter.characters} 字符，{seconds:.1f} 秒")
    print(f"    {outcome}")


# endregion measure


async def main(base_url: str) -> None:
    short = dict(CORPUS)
    for times in (1, 50):
        CORPUS.update({key: tuple(text * times for text in texts) for key, texts in short.items()})
        print(f"每条原文是课文里的 {times} 倍长")
        await measure("单 Agent，一次要两份", base_url, single)
        await measure("单 Agent，一份一份要", base_url, single, one_by_one)
        await measure("分开做", base_url, multi)

    CORPUS.update(short)
    OFFLINE.add("faq")
    print("问答库读不出来")
    await measure("单 Agent，一次要两份", base_url, single)
    await measure("分开做", base_url, multi)


if __name__ == "__main__":
    with start_mock_llm() as mock:
        asyncio.run(main(mock.base_url))
