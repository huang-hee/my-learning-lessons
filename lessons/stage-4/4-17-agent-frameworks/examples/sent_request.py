"""实际发给模型的是什么：把地址指向一个会记录请求的服务再看。请求本机的模拟模型。"""

import json
from typing import TypedDict
from urllib.request import ProxyHandler, build_opener

import use_solution  # noqa: F401
from chat import chat_model
from langgraph.graph import START, StateGraph
from langsmith import tracing_context
from lesson_kit import start_mock_llm


class State(TypedDict):
    question: str
    answer: str


def main() -> None:
    with start_mock_llm() as mock, tracing_context(enabled=False, parent=False):
        # region ask
        model = chat_model(mock.base_url)

        def reply(state: State) -> dict[str, str]:
            messages = [
                {"role": "system", "content": "你是差旅助手。"},
                {"role": "user", "content": state["question"]},
            ]
            return {"answer": model(messages)["message"]["content"] or ""}

        # endregion ask
        graph = StateGraph(State)
        graph.add_node("reply", reply)
        graph.add_edge(START, "reply")
        graph.compile().invoke({"question": "住宿限额？", "answer": ""})

        # region inspect
        with build_opener(ProxyHandler({})).open(f"{mock.url}/_mock/requests") as response:
            for request in json.load(response)["requests"]:
                print(f"model：{request['model']}")
                for message in request["messages"]:
                    print(f"{message['role']}：{message['content']}")
                print(f"tools：{[tool['function']['name'] for tool in request['tools']]}")
        # endregion inspect


if __name__ == "__main__":
    main()
