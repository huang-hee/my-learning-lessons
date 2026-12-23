"""示例共用：让模拟模型看起来会读提示词，让工具花一点时间。

模拟模型只认用户消息里的 [[scenario:…]]。这里在发请求之前，按提示词和问题替它决定这一步做什么，
再改写成场景标记。请求、用量、报错、耗时都是真的，只有「模型怎么想」是安排好的。
"""

import asyncio
import json
import os
import re
import uuid
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from dataclasses import replace

import use_solution  # noqa: F401
from chat import ChatMessage, Choice, Model, Usage, chat_model
from desk import Desk, JsonObject
from lesson_kit import start_mock_llm
from state import INSTRUCTIONS, Run

# region prompts
PROMPTS = {
    "prompt-v1": INSTRUCTIONS,
    "prompt-v2": INSTRUCTIONS + "\n- 城市名不带「市」字。\n- 能直接回答的，不要调用工具。",
    "prompt-v3": INSTRUCTIONS + "\n- 城市名不带「市」字。\n- 算数一律用 calculator，不要心算。",
}
# endregion prompts


@contextmanager
def mock_url() -> Iterator[str]:
    """本机模拟模型的地址。pnpm lesson demo 已经起好了就用它的，没有就自己起一个。"""
    if os.environ.get("LESSON_MOCK_LLM") == "1":
        yield os.environ["LLM_BASE_URL"]
        return
    with start_mock_llm() as mock:
        yield mock.base_url


def scenario(name: str, parameters: object = None) -> str:
    text = "" if parameters is None else " " + json.dumps(parameters, ensure_ascii=False)
    return f"[[scenario:{name}]]{text}"


def tool_results(messages: list[ChatMessage]) -> list[JsonObject]:
    """最后一条用户消息之后，收到了哪些工具结果。"""
    last = max(index for index, message in enumerate(messages) if message["role"] == "user")
    return [json.loads(m["content"] or "{}") for m in messages[last:] if m["role"] == "tool"]


def answer(results: list[JsonObject]) -> str:
    parts = []
    for result in results:
        if "weather" in result:
            parts.append(f"{result['city']} {result['weather']}")
        elif "value" in result:
            parts.append(f"等于 {result['value']}")
        elif "published" in result:
            parts.append("公告已经发出")
        else:
            parts.append("查不到")
    return "；".join(parts) + "。"


# region decide
def decide(prompt: str, question: str, results: list[JsonObject]) -> str:
    """这一步模型会怎么做，写成场景标记。"""
    if results:
        return scenario("structured-output", {"value": answer(results)})
    if "病历" in question:
        return scenario("refusal")
    if numbers := re.search(r"\d+\+\d+", question):
        if "能直接回答的，不要调用工具" in prompt:
            left, right = map(int, numbers[0].split("+"))
            return scenario("structured-output", {"value": f"等于 {left + right}。"})
        return scenario(
            "call-tool", {"name": "calculator", "arguments": {"expression": numbers[0]}}
        )
    if notice := re.search(r"发公告：(.+)", question):
        return scenario("call-tool", {"name": "publish_notice", "arguments": {"text": notice[1]}})
    cities = re.findall(r"[\u4e00-\u9fff]{2}(?=市)", question)
    suffix = "" if "不带「市」字" in prompt else "市"
    calls = [{"name": "get_weather", "arguments": {"city": city + suffix}} for city in cities]
    calls += [
        {"name": "get_weather", "arguments": {"city": city}}
        for city in ("上海", "北京", "成都")
        if city in question and city not in cities
    ]
    return scenario("call-tool", calls) if calls else scenario("default")


# endregion decide


THINKING = 0.12  # 模拟模型几乎立刻回复，这里多等一会儿，看得出模型占了多少时间


# region cache
class PromptCache:
    """模拟模型不上报缓存，这里照 4.6 的规则推算。

    开头和以前某次请求相同的部分算读缓存，其余算写缓存。没有模拟最短长度和过期时间。
    """

    def __init__(self) -> None:
        self.seen: list[str] = []

    def split(self, messages: list[ChatMessage], usage: Usage) -> Usage:
        text = json.dumps(messages, ensure_ascii=False)
        shared = max((len(os.path.commonprefix([text, old])) for old in self.seen), default=0)
        self.seen.append(text)
        read = usage.input_tokens * shared // len(text)
        return replace(usage, cached_tokens=read, cache_write_tokens=usage.input_tokens - read)


# endregion cache


def pretend(
    url: str, prompt: str, stumbles: list[str] | None = None, cache: PromptCache | None = None
) -> Model:
    """连到模拟模型。stumbles 列出前几次请求要撞上的故障，用完就恢复正常。"""
    ask = chat_model(url)
    planned = list(stumbles or [])

    async def model(messages: list[ChatMessage], max_output: int) -> Choice:
        last = max(index for index, message in enumerate(messages) if message["role"] == "user")
        if planned:
            line = scenario(planned.pop(0))
        else:
            line = decide(prompt, messages[last]["content"] or "", tool_results(messages))
        sent = [*messages]
        sent[last] = {"role": "user", "content": line}
        await asyncio.sleep(THINKING)
        choice = await ask(sent, max_output)
        if cache and choice["usage"]:
            choice["usage"] = cache.split(messages, choice["usage"])
        return choice

    return model


# region slow-desk
SECONDS: Mapping[str, float] = {"上海": 0.3, "北京": 0.2}


class SlowDesk(Desk):
    """查天气要等一会儿，上海比北京慢。"""

    async def call(self, name: str, arguments: str, key: str) -> JsonObject:
        if name == "get_weather":
            city = str(json.loads(arguments).get("city"))
            await asyncio.sleep(SECONDS.get(city, 0.02))
        return await super().call(name, arguments, key)


# endregion slow-desk


def new_run(question: str, version: str) -> Run:
    return Run(
        uuid.uuid4().hex,
        [
            {"role": "system", "content": PROMPTS[version]},
            {"role": "user", "content": question},
        ],
    )
