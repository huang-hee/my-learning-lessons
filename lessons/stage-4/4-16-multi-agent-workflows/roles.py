"""给每个角色配上自己的系统提示和工具，用 4.5 的 run_agent 跑。循环不再写一遍。"""

import asyncio
import json
import sys
from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

# 直接用 4.5 的参考答案：循环、预算、重试、取消都在里面
sys.path.append(str(Path(__file__).resolve().parents[1] / "4-5-stop-budget-recovery" / "solution"))
import desk  # noqa: E402
from agent import run_agent  # noqa: E402
from chat import (  # noqa: E402, F401
    ChatMessage,
    Choice,
    Model,
    ModelError,
    chat_model,
    judge_reply,
    read_tool_calls,
)
from history import print_history  # noqa: E402, F401
from state import Limits, Run, start_run  # noqa: E402

type JsonObject = dict[str, Any]


# region role
@dataclass(frozen=True)
class Tool:
    description: str
    parameters: Mapping[str, JsonObject]  # 参数名 → JSON Schema，全部必填
    run: Callable[..., Awaitable[JsonObject]]


@dataclass(frozen=True)
class Role:
    name: str
    instructions: str
    tools: Mapping[str, Tool]
    max_steps: int = 4

    def definitions(self) -> list[JsonObject]:
        """这个角色的请求里带哪些工具。"""
        return [define(name, tool) for name, tool in self.tools.items()]


# endregion role


def define(name: str, tool: Tool) -> JsonObject:
    schema = {
        "type": "object",
        "properties": dict(tool.parameters),
        "required": list(tool.parameters),
        "additionalProperties": False,
    }
    function = {"name": name, "description": tool.description, "parameters": schema}
    return {"type": "function", "function": function}


# region role-desk
class RoleDesk:
    """4.5 的工具台，只有这个角色的工具，都不改变外部状态。"""

    def __init__(self, role: Role) -> None:
        self.role = role
        self.tools = {name: desk.Tool("read") for name in role.tools}
        self.results: list[tuple[str, JsonObject]] = []  # 成功的结果，留给程序用

    async def call(self, name: str, arguments: str, key: str) -> JsonObject:
        if name not in self.role.tools:
            return desk.tool_error("unknown_tool", f"没有 {name} 这个工具")
        try:
            result = await self.role.tools[name].run(**json.loads(arguments))
        except (ValueError, TypeError) as error:
            return desk.tool_error("rejected", str(error))
        except OSError as error:
            return desk.tool_error("unavailable", str(error))
        self.results.append((name, result))
        return result


# endregion role-desk


class RoleFailed(ConnectionError):
    """没有干完：模型请求失败、回复没写完，或者步数用完。"""


# region meter
@dataclass
class Meter:
    """记下一共请求了几次模型、发出去多少字符。算法和 4.5 的 reserve 相同。"""

    requests: int = 0
    characters: int = 0

    def count(self, messages: Sequence[ChatMessage], tools: Sequence[JsonObject]) -> None:
        body = {"messages": messages, "tools": tools}
        self.requests += 1
        self.characters += len(json.dumps(body, ensure_ascii=False))


# endregion meter


# region cue
type Cue = Callable[[list[ChatMessage]], str]


def call(*calls: tuple[str, JsonObject]) -> str:
    payload = [{"name": name, "arguments": arguments} for name, arguments in calls]
    return f"[[scenario:call-tool]] {json.dumps(payload, ensure_ascii=False)}"


def say(text: str) -> str:
    return f"[[scenario:structured-output]] {json.dumps({'value': text}, ensure_ascii=False)}"


# endregion cue


@dataclass
class Studio:
    """所有角色共用的模型连接。cues 里是模拟模型的剧本，接真实模型时不需要。"""

    base_url: str
    cues: Mapping[str, Cue]
    meter: Meter = field(default_factory=Meter)
    delay: float = 0  # 每次请求多等几秒，代替真实模型的生成时间
    runs: list[tuple[str, Run]] = field(default_factory=list)  # 谁跑了哪一次，留着排查

    # region model-for
    def model_for(self, role: Role) -> Model:
        """这个角色用的模型：请求里只带它自己的工具。"""
        model = chat_model(self.base_url, definitions=role.definitions)

        async def ask(messages: list[ChatMessage], max_output: int) -> Choice:
            self.meter.count(messages, role.definitions())
            await asyncio.sleep(self.delay)
            # 剧本作为最后一条消息发出去，不写进历史，也不计入字符数
            cue: ChatMessage = {"role": "user", "content": self.cues[role.name](messages)}
            return await model([*messages, cue], max_output)

        return ask

    # endregion model-for


# region run-role
async def run_role(
    role: Role, prompt: str, studio: Studio
) -> tuple[str, list[tuple[str, JsonObject]]]:
    """让一个角色干完一件活，返回它的答复，和每次工具调用的结果。"""
    run = start_run(prompt, [{"role": "system", "content": role.instructions}])
    studio.runs.append((role.name, run))
    tools = RoleDesk(role)
    limits = Limits(steps=role.max_steps)
    await run_agent(run, studio.model_for(role), tools, limits, definitions=role.definitions)
    if run.status != "completed":
        raise RoleFailed(f"{role.name} 没有做完，停在 {run.status}")
    return run.answer or "", tools.results


# endregion run-role
