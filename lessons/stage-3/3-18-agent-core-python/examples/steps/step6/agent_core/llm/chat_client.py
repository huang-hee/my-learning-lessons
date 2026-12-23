import json
import re
from collections.abc import AsyncGenerator
from contextlib import aclosing
from dataclasses import dataclass
from typing import Literal, NotRequired, TypedDict

import httpx

from agent_core.config import LlmConfig
from agent_core.llm.accumulator import ModelReply, ReplyAccumulator, repair_surrogates
from agent_core.llm.sse import EventTooLargeError, read_sse_data

MAX_REPLY_BYTES = 4 * 1024 * 1024
"""一次回复的文字和工具参数合计的上限，避免异常的模型服务占满内存。"""


class FunctionCall(TypedDict):
    name: str
    arguments: str


class ToolCallMessage(TypedDict):
    id: str
    type: Literal["function"]
    function: FunctionCall


class ChatMessage(TypedDict):
    """发给模型的消息，格式与 OpenAI Chat Completions 一致；不同角色用到的字段不同。"""

    role: Literal["user", "assistant", "tool"]
    content: str | None
    tool_calls: NotRequired[list[ToolCallMessage]]
    tool_call_id: NotRequired[str]


type ModelErrorCode = Literal[
    "llm_timeout", "llm_rate_limited", "llm_error", "llm_stream_interrupted"
]


class ModelError(Exception):
    def __init__(
        self, code: ModelErrorCode, message: str, details: dict[str, object] | None = None
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details


@dataclass(frozen=True, slots=True)
class TextDelta:
    text: str


type ReplyPart = TextDelta | ModelReply
"""stream() 依次产出：若干段新到的文字，最后是完整的回复。"""


class ChatClient:
    """请求兼容 OpenAI Chat Completions 的模型服务。

    整个进程共用一个 httpx.AsyncClient（连接池），由调用方创建和关闭。
    它的超时要设成 None：httpx 的超时是每一次读、写各自计时（默认 5 秒），
    而规格的 LLM_TIMEOUT_MS 是从发出请求到读完整个流的总时长，由调用方用 asyncio.timeout 控制。
    """

    def __init__(self, http: httpx.AsyncClient, config: LlmConfig) -> None:
        self._http = http
        self._config = config

    # region 请求模型
    async def stream(
        self, messages: list[ChatMessage], tools: list[dict[str, object]]
    ) -> AsyncGenerator[ReplyPart, None]:
        """发起一次流式请求，边收边产出文字，最后产出完整的回复。

        调用方必须用 contextlib.aclosing 包住：提前结束（取消、超时、调用方出错）时，
        生成器立即收尾、关闭 HTTP 连接，而不是等垃圾回收。
        调用方处理文字时出的错（如写库失败）发生在调用方自己的代码里，不会被这里的 except 接住，
        所以不会被误判成模型的错误。
        """
        connected = False
        try:
            async with self._http.stream(
                "POST",
                f"{self._config.base_url}/chat/completions",
                json={
                    "model": self._config.model,
                    "messages": messages,
                    "tools": tools,
                    "stream": True,
                    "stream_options": {"include_usage": True},
                },
                headers=self._headers(),
            ) as response:
                if response.status_code == 429:
                    raise ModelError("llm_rate_limited", "模型服务限流", retry_after_of(response))
                connected = True
                if not response.is_success:
                    raise ModelError("llm_error", f"模型服务返回 {response.status_code}")
                # 200 但返回网页或 JSON：多半是地址填错，或中间的网关返回了错误页
                content_type = response.headers.get("content-type", "")
                if content_type.partition(";")[0].strip().lower() != "text/event-stream":
                    raise ModelError(
                        "llm_error", f"模型服务返回的不是事件流：{content_type or '没有类型'}"
                    )
                async with aclosing(read_reply(response)) as parts:
                    async for part in parts:
                        yield part
        except EventTooLargeError as error:
            raise ModelError("llm_error", str(error)) from error
        except httpx.HTTPError as error:
            # 连上之前出错是模型服务不可用，连上之后出错是流被中途切断
            if not connected:
                raise ModelError("llm_error", f"无法连接模型服务：{error!r}") from error
            raise ModelError(
                "llm_stream_interrupted", f"与模型服务的连接中断：{error!r}"
            ) from error

    # endregion 请求模型

    def _headers(self) -> dict[str, str]:
        if self._config.api_key == "":
            return {}
        return {"Authorization": f"Bearer {self._config.api_key}"}


async def read_reply(response: httpx.Response) -> AsyncGenerator[ReplyPart, None]:
    accumulator = ReplyAccumulator()
    async with aclosing(read_sse_data(response.aiter_bytes())) as datas:
        async for data in datas:
            if data == "[DONE]":
                if rest := accumulator.finish():
                    yield TextDelta(rest)
                yield accumulator.result()
                return
            text = accumulator.add(parse_chunk(data))
            if accumulator.size > MAX_REPLY_BYTES:
                raise ModelError("llm_error", "模型的回复过大")
            if text != "":
                yield TextDelta(text)
    # 流正常结束却没有收到 [DONE]：回复可能不完整，不能当作成功
    raise ModelError("llm_stream_interrupted", "模型的流在 [DONE] 之前结束")


def parse_chunk(data: str) -> dict[str, object]:
    try:
        chunk = json.loads(data)
    except (ValueError, RecursionError) as error:
        raise ModelError("llm_error", "模型返回的分片不是合法 JSON") from error
    if not isinstance(chunk, dict):
        raise ModelError("llm_error", "模型返回的分片不是 JSON 对象")
    # 已经开始输出之后才出错时，状态码早就发出去了，错误只能放在流里
    failure = chunk.get("error")
    if isinstance(failure, dict):
        message = failure.get("message")
        reason = repair_surrogates(message) if isinstance(message, str) else "没有说明"
        raise ModelError("llm_error", f"模型在输出途中报错：{reason}")
    if not isinstance(chunk.get("choices"), list | None):
        raise ModelError("llm_error", "模型返回的分片里 choices 不是数组")
    return chunk


def retry_after_of(response: httpx.Response) -> dict[str, object] | None:
    header = response.headers.get("retry-after", "")
    # 只认秒数；HTTP 日期格式的 Retry-After 不换算，也不让超长的数字串拖慢 int()
    return {"retry_after": int(header)} if re.fullmatch(r"[0-9]{1,9}", header) else None
