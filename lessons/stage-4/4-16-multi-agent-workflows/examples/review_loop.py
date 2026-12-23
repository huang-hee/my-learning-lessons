"""写一稿、评一次、改一稿，直到合格、轮数用完，或者不再变好。请求本机的模拟模型。"""

import asyncio
import re
from dataclasses import dataclass

import use_solution  # noqa: F401
from lesson_kit import start_mock_llm

from real_agents import TEXT
from roles import ChatMessage, JsonObject, Role, RoleFailed, Studio, Tool, call, run_role, say

PASS = 85


@dataclass(frozen=True)
class Review:
    score: int
    advice: str


async def write(topic: str, last: str, advice: str, studio: Studio) -> str:
    role = Role("author", "你写一句话的通知。有上一稿和意见时，按意见改。", {})
    prompt = f"主题：{topic}\n上一稿：{last or '没有'}\n意见：{advice or '没有'}"
    answer, _ = await run_role(role, prompt, studio)
    return answer


async def review(draft: str, studio: Studio) -> Review:
    marks: list[Review] = []

    async def submit(score: int, advice: str) -> JsonObject:
        marks.append(Review(score, advice))
        return {"received": True}

    rules = "你只评审通知，不改写。写明期限 40 分，写明材料 40 分，一句话说完 20 分。"
    fields: dict[str, JsonObject] = {"score": {"type": "integer"}, "advice": TEXT}
    tools = {"submit_review": Tool("交评分和修改意见。", fields, submit)}
    await run_role(Role("critic", rules, tools), draft, studio)
    if not marks:
        raise RoleFailed("评审没有交评分")
    return marks[-1]


# region improve
async def improve(topic: str, studio: Studio, max_rounds: int = 4) -> tuple[str, str]:
    """返回最好的一稿，和停下的原因。"""
    best, best_score = "", -1
    advice = ""
    for number in range(1, max_rounds + 1):
        draft = await write(topic, best, advice, studio)
        mark = await review(draft, studio)
        print(f"  第 {number} 稿 {mark.score} 分：{draft}")
        if mark.score <= best_score:
            return best, "没有变好"
        best, best_score, advice = draft, mark.score, mark.advice
        if mark.score >= PASS:
            return best, "合格"
    return best, "轮数用完"


# endregion improve


# region cues
DRAFTS = {
    "难改": ["请及时报销。", "返程后十日内报销。", "返程十日内，请大家务必尽快报销。"],
    "好改": ["返程后十日内报销。", "返程后十日内报销，附行程单。"],
}


def make_cues(topic: str) -> dict[str, object]:
    drafts = iter(DRAFTS[topic])

    def critic(messages: list[ChatMessage]) -> str:
        if messages[-1]["role"] == "tool":
            return say("评完了。")
        draft = messages[1]["content"] or ""
        score = 20 + 40 * bool(re.search("十日内", draft)) + 40 * ("行程单" in draft)
        return call(("submit_review", {"score": score, "advice": "写明期限和要附的材料"}))

    return {"author": lambda messages: say(next(drafts)), "critic": critic}


# endregion cues


async def main(base_url: str) -> None:
    for topic in DRAFTS:
        studio = Studio(base_url, make_cues(topic))  # type: ignore[arg-type]
        print(topic)
        best, reason = await improve(topic, studio)
        print(f"  停下：{reason}，请求模型 {studio.meter.requests} 次，采用：{best}")


if __name__ == "__main__":
    with start_mock_llm() as mock:
        asyncio.run(main(mock.base_url))
