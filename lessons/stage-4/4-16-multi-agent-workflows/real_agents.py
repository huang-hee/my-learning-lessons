"""把 workflow.py 要的两个函数，换成两个会请求模型的 Agent。"""

import re

from workflow import Evidence, EvidenceSet, Request, Researcher, Source, Writer

from agents import CORPUS, OFFLINE
from roles import ChatMessage, JsonObject, Role, RoleFailed, Studio, Tool, call, run_role, say

TEXT: JsonObject = {"type": "string"}
TEXTS: JsonObject = {"type": "array", "items": TEXT}


# region search
async def search(topic: str, source: Source) -> JsonObject:
    """两份资料都从这里读。真实项目换成 4.13 的检索。"""
    if source in OFFLINE:
        raise OSError("资料暂不可读")
    return {"passages": list(CORPUS.get((topic, source), ()))}


# endregion search


# region researcher
def make_researcher(studio: Studio) -> Researcher:
    async def research(topic: str, source: Source) -> EvidenceSet:
        async def search_source(topic: str) -> JsonObject:
            return await search(topic, source)

        role = Role(
            name="researcher",
            instructions="你只负责查资料。用 search 查用户给的主题。查到就停，不要总结，不要建议。",
            tools={"search": Tool("按主题查资料，返回原文。", {"topic": TEXT}, search_source)},
        )
        _, results = await run_role(role, topic, studio)
        found = [result["passages"] for _, result in results]
        if not found:
            raise RoleFailed(f"{source} 没有查成")
        # 证据从工具结果里取，不从模型的话里取：模型复述时可能改字
        return tuple(Evidence(source, text) for passages in found for text in passages)

    return research


# endregion researcher


# region writer
def make_writer(studio: Studio) -> Writer:
    async def write(request: Request, evidence: EvidenceSet) -> EvidenceSet:
        table = {f"E{number}": item for number, item in enumerate(evidence, 1)}
        chosen: list[str] = []

        async def submit(ids: list[str]) -> JsonObject:
            unknown = [id_ for id_ in ids if id_ not in table]
            if unknown:
                raise ValueError(f"没有这些编号：{'、'.join(unknown)}")
            chosen[:] = ids
            return {"accepted": len(ids)}

        role = Role(
            name="writer",
            instructions=(
                "你只负责写稿。从给你的条目里挑选、排序，用 submit_draft 交编号。\n"
                "- 速览只留最要紧的一条。\n- 对照时每个来源至少留一条。"
            ),
            tools={"submit_draft": Tool("交稿。ids 是条目编号。", {"ids": TEXTS}, submit)},
        )
        lines = [f"[{id_}] {item.source}：{item.text}" for id_, item in table.items()]
        style = "速览" if request.mode == "brief" else "对照"
        prompt = f"主题：{request.topic}\n写法：{style}\n" + "\n".join(lines)
        await run_role(role, prompt, studio)
        return tuple(table[id_] for id_ in chosen)

    return write


# endregion writer


# region cues
def researcher_cue(messages: list[ChatMessage]) -> str:
    if messages[-1]["role"] == "tool":
        return say("查完了。")
    return call(("search", {"topic": messages[-1]["content"]}))


def writer_cue(messages: list[ChatMessage]) -> str:
    if messages[-1]["role"] == "tool":
        return say("交稿了。")
    prompt = messages[1]["content"] or ""
    ids = re.findall(r"^\[(\w+)\]", prompt, re.M)
    return call(("submit_draft", {"ids": ids[:1] if "写法：速览" in prompt else ids}))


CUES = {"researcher": researcher_cue, "writer": writer_cue}
# endregion cues
