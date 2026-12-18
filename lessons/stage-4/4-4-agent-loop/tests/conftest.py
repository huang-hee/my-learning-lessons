"""从本次判题指定的目录导入 Agent。"""

from typing import TYPE_CHECKING, Protocol, cast

import pytest
from lesson_kit import import_target

if TYPE_CHECKING:
    from agent import RunResult
    from chat import Model


class Runner(Protocol):
    def __call__(self, prompt: str, model: "Model", *, max_steps: int = 5) -> "RunResult": ...


@pytest.fixture(scope="session")
def run_agent() -> Runner:
    return cast(Runner, import_target("agent").run_agent)
