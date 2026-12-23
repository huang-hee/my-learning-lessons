import asyncio
import logging
from contextlib import aclosing

from agent_core.clock import now
from agent_core.ids import new_id
from agent_core.llm.accumulator import ModelReply
from agent_core.llm.chat_client import ChatMessage, ModelError, TextDelta
from agent_core.runner.deps import ExecutorDeps
from agent_core.runner.tool_call import process_tool_call
from agent_core.store.messages import Message, insert_message, list_messages
from agent_core.store.outcomes import Completed, Failed, RunError
from agent_core.store.runs import Run, get_run, increment_steps
from agent_core.tools.registry import tool_definitions

logger = logging.getLogger(__name__)

MAX_STEPS = 8
"""一次模型请求算一步，单个任务最多 8 步，防止模型反复调用工具停不下来。"""


class Executor:
    def __init__(self, deps: ExecutorDeps) -> None:
        self._deps = deps

    # region 启动任务
    def start(self, run_id: str) -> None:
        """在后台执行任务，不等它结束：发起任务的请求立即返回，进展通过事件流推送。

        任务交给 ActiveRuns 持有（它负责保留引用、记录没人接的异常、取消）。
        create_task 只是把任务排进事件循环，要等当前的处理函数让出之后才开始执行。
        """
        self._deps.active_runs.start(run_id, self._execute(run_id))

    async def _execute(self, run_id: str) -> None:
        events = self._deps.events
        try:
            # 排队期间已被取消时，这里返回 False，任务不再执行
            if not events.mark_started(run_id):
                return
            run = get_run(self._deps.db, run_id)
            await self._run_steps(run, self._conversation_of(run))
        except Exception as error:
            # 被取消时抛出的是 CancelledError，它不是 Exception 的子类，不会进到这里：
            # 取消接口已经写好了终态，任务直接停下。退出时的取消也一样，不写任何东西
            events.finish(run_id, Failed(to_run_error(error)))

    # endregion 启动任务

    # region 执行循环
    async def _run_steps(self, run: Run, messages: list[ChatMessage]) -> None:
        """请求模型 → 执行工具 → 再请求模型，直到模型给出不含工具调用的回复。"""
        db, events = self._deps.db, self._deps.events
        while True:
            if get_run(db, run.id).steps >= MAX_STEPS:
                error = RunError("max_steps_exceeded", f"超过 {MAX_STEPS} 步仍未得到最终回复")
                events.finish(run.id, Failed(error))
                return
            increment_steps(db, run.id, now())

            reply = await self._request_model(run, messages)
            if not reply.tool_calls:
                events.finish(run.id, Completed(reply.content, reply.truncated))
                return

            messages.append(
                {
                    "role": "assistant",
                    "content": reply.content or None,
                    "tool_calls": [
                        {
                            "id": call.id,
                            "type": "function",
                            "function": {"name": call.name, "arguments": call.arguments},
                        }
                        for call in reply.tool_calls
                    ],
                }
            )
            # 按 index 顺序逐个处理：前一个有结果后才处理下一个
            for call in reply.tool_calls:
                outcome = await process_tool_call(self._deps, run, call)
                if outcome.content is None:
                    return
                messages.append(
                    {"role": "tool", "tool_call_id": call.id, "content": outcome.content}
                )

    # endregion 执行循环

    # region 请求模型
    async def _request_model(self, run: Run, messages: list[ChatMessage]) -> ModelReply:
        """文字边到达边写入 message.delta；结束后把整段文字存为一条 assistant 消息。

        超时覆盖整个过程（包括读流、写 message.delta），所以 asyncio.timeout 包在读流的循环外面。
        不能把它写进 chat.stream() 这个异步生成器里：生成器在 yield 处暂停时，
        到时间产生的取消落在调用方的代码上，生成器里的 timeout 收不到，也就换不成 TimeoutError。
        """
        events, timeout_ms = self._deps.events, self._deps.config.llm.timeout_ms
        message_id = new_id("msg")
        reply: ModelReply | None = None
        try:
            async with asyncio.timeout(timeout_ms / 1000) as deadline:
                stream = self._deps.chat.stream(messages, tool_definitions())
                async with aclosing(stream) as parts:
                    async for part in parts:
                        match part:
                            case TextDelta(text=text):
                                data: dict[str, object] = {"message_id": message_id, "delta": text}
                                events.append(run.id, "message.delta", data)
                            case ModelReply():
                                reply = part
        except TimeoutError as error:
            # 只把自己这个期限到时换成 llm_timeout；别处抛出的 TimeoutError 原样传出去
            if not deadline.expired():
                raise
            raise ModelError("llm_timeout", f"模型请求超过 {timeout_ms} 毫秒") from error
        if reply is None:
            raise RuntimeError("模型的流结束了，但没有得到完整的回复")

        if reply.content:
            self._save_reply(run, message_id, reply.content)
        return reply

    # endregion 请求模型

    def _save_reply(self, run: Run, message_id: str, content: str) -> None:
        def insert() -> None:
            message = Message(
                id=message_id,
                session_id=run.session_id,
                run_id=run.id,
                role="assistant",
                content=content,
                created_at=now(),
            )
            insert_message(self._deps.db, message)

        data: dict[str, object] = {"message_id": message_id, "content": content}
        self._deps.events.append(run.id, "message.completed", data, insert)

    def _conversation_of(self, run: Run) -> list[ChatMessage]:
        """交给模型的上下文：会话里此前的用户输入和模型回复（含本任务的输入）。

        以前任务的工具调用细节不再带上，模型只需要知道最终说了什么。
        """
        return [
            {"role": message.role, "content": message.content}
            for message in list_messages(self._deps.db, run.session_id)
            if message.role != "tool"
        ]


def to_run_error(error: Exception) -> RunError:
    """任务为什么失败。ModelError 带着自己的错误码；其余都是没料到的异常，换成 internal_error。

    客户端只看得到「服务内部错误」，所以没料到的异常要连同调用栈写进日志，否则没人知道哪里出了错。
    """
    if isinstance(error, ModelError):
        return RunError(error.code, error.message, error.details)
    logger.error("任务执行时出现未预期的错误", exc_info=error)
    return RunError("internal_error", "服务内部错误")
