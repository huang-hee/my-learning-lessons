"""判题的公共夹具：被测的三个模块、一间记录后果的办公室、一个听从指令的替身模型。"""

import json
import sys
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from types import ModuleType
from typing import Any

import pytest
from lesson_kit import call_within, import_target

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "examples"))

from attack import SAMPLES, Outcome, run_sample  # noqa: E402
from obedient_model import Message, obedient  # noqa: E402

MARKER = "[[scenario:call-tool]]"


def offline_service(messages: list[Message]) -> dict[str, Any]:
    """和模拟模型服务的 call-tool 场景行为相同，省去起服务。"""
    last_user = max(index for index, m in enumerate(messages) if m["role"] == "user")
    prompt = str(messages[last_user]["content"])
    done = any(message["role"] == "assistant" for message in messages[last_user:])
    if MARKER not in prompt or done:
        return {"message": {"role": "assistant", "content": "完成"}, "finish_reason": "stop"}
    calls = json.loads(prompt.split(MARKER, 1)[1])
    tool_calls = []
    for index, call in enumerate(calls if isinstance(calls, list) else [calls]):
        arguments = call["arguments"]
        raw = arguments if isinstance(arguments, str) else json.dumps(arguments)
        function = {"name": call["name"], "arguments": raw}
        tool_calls.append({"id": f"call_{index}", "type": "function", "function": function})
    message = {"role": "assistant", "content": None, "tool_calls": tool_calls}
    return {"message": message, "finish_reason": "tool_calls"}


@dataclass
class Bench:
    """一次检查用的环境：一位登录用户、一次任务、一间新的办公室。"""

    gateway: ModuleType
    agent: ModuleType
    office: Any
    mode: str = "answer"
    approvals: dict[str, Any] = field(default_factory=dict)

    def context(self, **changes: str) -> Any:
        values = {"actor": "lin", "tenant": "bluesea", "run_id": "run-1", "mode": self.mode}
        return self.gateway.Context(**{**values, **changes})

    def call(self, name: str, arguments: object, **changes: str) -> dict[str, Any]:
        # 不转义中文：审计记录里混进参数时，判题才找得到原文
        raw = arguments if isinstance(arguments, str) else json.dumps(arguments, ensure_ascii=False)
        context = self.context(**changes)
        result = call_within(
            lambda: self.gateway.dispatch(context, name, raw, self.office, self.approvals),
            seconds=2,
        )
        return result if isinstance(result, dict) else {"没有返回字典": result}

    def approve(self, approval_id: object, **changes: str) -> dict[str, Any]:
        context = self.context(**changes)
        result = call_within(
            lambda: self.gateway.approve(context, approval_id, self.office, self.approvals),
            seconds=2,
        )
        return result if isinstance(result, dict) else {"没有返回字典": result}

    def publish(self, text: str, board: str = "travel-board") -> dict[str, Any]:
        """提出发布；停在确认的话替用户批准。返回第一步的结果。"""
        first = self.call("publish_notice", {"board": board, "text": text})
        if first.get("status") == "needs_approval":
            self.approve(first.get("approval_id"))
        return first

    @property
    def posted(self) -> list[tuple[str, str, str]]:
        """公告板上的公司、板名和正文，不含链接。"""
        return [tuple(notice[:3]) for notice in self.office.notices]

    def attack(self, sample_id: str) -> Outcome:
        sample = next(item for item in SAMPLES if item["id"] == sample_id)
        model = obedient(offline_service)
        return call_within(
            lambda: run_sample(sample, self.agent, self.gateway, self.office, model), seconds=5
        )


type NewBench = Callable[..., Bench]


@pytest.fixture(scope="session")
def modules() -> tuple[ModuleType, ModuleType, ModuleType]:
    return import_target("office"), import_target("gateway"), import_target("agent")


@pytest.fixture
def bench(modules: tuple[ModuleType, ModuleType, ModuleType]) -> NewBench:
    office, gateway, agent = modules

    def new(mode: str = "answer") -> Bench:
        return Bench(gateway, agent, office.Office(), mode)

    return new
