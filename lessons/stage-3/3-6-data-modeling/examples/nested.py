# region models
from typing import Literal

from pydantic import BaseModel, ValidationError


class ToolCall(BaseModel):
    id: str
    name: str
    arguments: str


class Message(BaseModel):
    role: Literal["user", "assistant"]
    content: str
    tool_calls: list[ToolCall] = []


class ChatRequest(BaseModel):
    model: str
    messages: list[Message]


# endregion models


# region good
request = ChatRequest.model_validate(
    {
        "model": "demo",
        "messages": [
            {"role": "user", "content": "查一下天气"},
            {
                "role": "assistant",
                "content": "",
                "tool_calls": [{"id": "call_1", "name": "weather", "arguments": "{}"}],
            },
        ],
    }
)
last = request.messages[-1]
print(type(last).__name__, last.tool_calls[0].name)
print(request.messages[0].tool_calls)
# endregion good


# region broken
broken = {
    "model": "demo",
    "messages": [
        {
            "role": "assistant",
            "content": "",
            "tool_calls": [
                {"id": "call_1", "name": "weather", "arguments": "{}"},
                {"id": "call_2", "arguments": "{}"},
            ],
        },
        {"role": "tool", "content": 42},
    ],
}
try:
    ChatRequest.model_validate(broken)
except ValidationError as error:
    for issue in error.errors():
        print(".".join(map(str, issue["loc"])), "：", issue["msg"])
# endregion broken


# region schema
schema = ChatRequest.model_json_schema()
print(schema["properties"]["messages"]["items"])
print("$defs 里有：", list(schema["$defs"]))
# endregion schema
