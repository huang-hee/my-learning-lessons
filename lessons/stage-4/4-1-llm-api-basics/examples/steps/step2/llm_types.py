from typing import NotRequired, TypedDict


class Message(TypedDict):
    role: str
    content: str


class Usage(TypedDict):
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int


class Delta(TypedDict):
    content: NotRequired[str | None]


class Choice(TypedDict):
    delta: Delta


class Chunk(TypedDict, total=False):
    choices: list[Choice]
    usage: Usage | None
