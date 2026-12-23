"""完整回放要存哪些东西。只有用户同意时才存，到期就删。"""

import asyncio
import json
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any

import use_solution  # noqa: F401
from agent import run_agent
from chat import ChatMessage, read_tool_calls
from desk import WEATHER, Desk, JsonObject
from pretend import PROMPTS, mock_url, new_run, pretend
from state import Limits, Run


# region bundle
def make_bundle(run: Run, limits: Limits, version: str, *, agreed: bool) -> dict[str, Any] | None:
    """没有同意就返回 None，只有追踪，没有正文。"""
    if not agreed:
        return None
    return {
        "run_id": run.id,
        "expires_at": (datetime.now(UTC) + timedelta(days=30)).isoformat(),
        "prompt_version": version,
        "model_name": "mock",
        "settings": {"output_tokens": limits.output_tokens},
        "chunks": [],  # 查过知识库时，存每个片段的 ID、文档和版本，见 4.12
        "messages": run.messages,  # 问题、工具的参数和结果、回答都在里面
    }


# endregion bundle


# region recorded
@dataclass
class RecordedDesk(Desk):
    """不再真的执行，照着记录回答。记录里没有的调用，说明模型这次走了别的路。"""

    recorded: dict[tuple[str, str], JsonObject] = field(default_factory=dict)

    async def call(self, name: str, arguments: str, key: str) -> JsonObject:
        missing: JsonObject = {"error": {"code": "not_recorded", "message": "记录里没有"}}
        return self.recorded.get((name, arguments), missing)


def tool_records(messages: list[ChatMessage]) -> dict[tuple[str, str], JsonObject]:
    results = {m["tool_call_id"]: m["content"] for m in messages if m["role"] == "tool"}
    return {
        (name, arguments): json.loads(results[call_id] or "{}")
        for message in messages
        for call_id, name, arguments in read_tool_calls(message)
    }


# endregion recorded


async def main(url: str) -> None:
    version, limits = "prompt-v1", Limits()

    async def ask(desk: Desk) -> Run:
        run = new_run("上海今天天气怎么样？", version)
        return await run_agent(run, pretend(url, PROMPTS[version]), desk, limits)

    # region replay
    then = await ask(Desk())
    print(f"当时：{then.answer}")
    print(f"用户没同意：{make_bundle(then, limits, version, agreed=False)}")
    bundle = make_bundle(then, limits, version, agreed=True)
    assert bundle is not None

    WEATHER["上海"] = "31 度，雷阵雨"  # 过了两天，天气变了
    print(f"今天重跑，工具真的执行：{(await ask(Desk())).answer}")
    desk = RecordedDesk(recorded=tool_records(bundle["messages"]))
    print(f"今天重跑，工具照记录回答：{(await ask(desk)).answer}")
    # endregion replay


if __name__ == "__main__":
    with mock_url() as mock:
        asyncio.run(main(mock))
