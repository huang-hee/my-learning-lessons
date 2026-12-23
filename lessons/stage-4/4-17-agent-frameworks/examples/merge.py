"""两个节点同时写一个字段：没有合并规则会报错，加上之后收成一个列表。不请求模型。"""

import operator
from typing import Annotated, TypedDict

import use_solution  # noqa: F401
from langgraph.errors import InvalidUpdateError
from langgraph.graph import START, StateGraph
from langsmith import tracing_context


# region states
class LastValue(TypedDict):
    notes: list[str]


class Merged(TypedDict):
    notes: Annotated[list[str], operator.add]  # 合并规则：两个列表相加


# endregion states


# region build
def run(state_type: type) -> list[str]:
    graph = StateGraph(state_type)
    graph.add_node("handbook", lambda state: {"notes": ["附行程单"]})
    graph.add_node("faq", lambda state: {"notes": ["电子件可传原件"]})
    graph.add_edge(START, "handbook")  # 两条边都从起点出发，两个节点同时执行
    graph.add_edge(START, "faq")
    return graph.compile().invoke({"notes": []})["notes"]


# endregion build


def main() -> None:
    try:
        run(LastValue)
    except InvalidUpdateError as error:
        print(f"没有合并规则：{type(error).__name__}")
        print("  " + str(error).splitlines()[0])
    print(f"加上 operator.add：{run(Merged)}")


if __name__ == "__main__":
    with tracing_context(enabled=False, parent=False):
        main()
