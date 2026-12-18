"""两种实现共用的状态和业务动作。"""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal, TypedDict


# #region state
class State(TypedDict):
    request: str
    max_rounds: int
    rounds: int
    status: Literal["running", "done", "budget", "tool_error"]
    code: str | None
    observation: str | None
    answer: str | None
    error: str | None
    trace: tuple[str, ...]


# #endregion state


# #region interfaces
@dataclass(frozen=True)
class Lookup:
    code: str


@dataclass(frozen=True)
class Answer:
    text: str


type Model = Callable[[str, str | None], Lookup | Answer]
type Tool = Callable[[str], str]


class ToolUnavailable(RuntimeError):
    """查询工具暂时无法读取制度。"""


# #endregion interfaces


def initial_state(request: str, max_rounds: int) -> State:
    if max_rounds < 0:
        raise ValueError("模型轮数上限不能小于零")
    return {
        "request": request,
        "max_rounds": max_rounds,
        "rounds": 0,
        "status": "running",
        "code": None,
        "observation": None,
        "answer": None,
        "error": None,
        "trace": (),
    }


# #region guard
def guard(state: State) -> State:
    if state["rounds"] < state["max_rounds"]:
        return state
    return {**state, "status": "budget", "trace": (*state["trace"], "budget:stop")}


# #endregion guard


# #region call_model
def call_model(state: State, model: Model) -> State:
    reply = model(state["request"], state["observation"])
    rounds = state["rounds"] + 1
    if isinstance(reply, Lookup):
        return {
            **state,
            "rounds": rounds,
            "code": reply.code,
            "trace": (*state["trace"], "model:lookup"),
        }
    return {
        **state,
        "rounds": rounds,
        "status": "done",
        "code": None,
        "answer": reply.text,
        "trace": (*state["trace"], "model:answer"),
    }


# #endregion call_model


# #region call_tool
def call_tool(state: State, lookup: Tool) -> State:
    code = state["code"]
    if code is None:
        raise RuntimeError("没有待执行的查询")
    try:
        observation = lookup(code)
    except ToolUnavailable as error:
        return {
            **state,
            "status": "tool_error",
            "error": str(error),
            "trace": (*state["trace"], "tool:error"),
        }
    return {
        **state,
        "code": None,
        "observation": observation,
        "trace": (*state["trace"], "tool:ok"),
    }


# #endregion call_tool
