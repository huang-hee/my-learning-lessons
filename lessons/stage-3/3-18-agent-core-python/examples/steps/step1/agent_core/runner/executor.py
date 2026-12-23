import logging

from agent_core.llm.accumulator import ModelReply
from agent_core.llm.chat_client import ChatMessage
from agent_core.runner.deps import ExecutorDeps
from agent_core.store.outcomes import RunError
from agent_core.store.runs import Run
from agent_core.todo import unfinished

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
        return None

    async def _execute(self, run_id: str) -> None:
        raise unfinished(4, "runner/executor.py 的 _execute")

    # endregion 启动任务

    # region 执行循环
    async def _run_steps(self, run: Run, messages: list[ChatMessage]) -> None:
        """请求模型 → 执行工具 → 再请求模型，直到模型给出不含工具调用的回复。"""
        raise unfinished(4, "runner/executor.py 的 _run_steps")

    # endregion 执行循环

    # region 请求模型
    async def _request_model(self, run: Run, messages: list[ChatMessage]) -> ModelReply:
        """文字边到达边写入 message.delta；结束后把整段文字存为一条 assistant 消息。

        超时覆盖整个过程（包括读流、写 message.delta），所以 asyncio.timeout 包在读流的循环外面。
        不能把它写进 chat.stream() 这个异步生成器里：生成器在 yield 处暂停时，
        到时间产生的取消落在调用方的代码上，生成器里的 timeout 收不到，也就换不成 TimeoutError。
        """
        raise unfinished(4, "runner/executor.py 的 _request_model")

    # endregion 请求模型

    def _save_reply(self, run: Run, message_id: str, content: str) -> None:
        raise unfinished(4, "runner/executor.py 的 _save_reply")

    def _conversation_of(self, run: Run) -> list[ChatMessage]:
        """交给模型的上下文：会话里此前的用户输入和模型回复（含本任务的输入）。

        以前任务的工具调用细节不再带上，模型只需要知道最终说了什么。
        """
        raise unfinished(4, "runner/executor.py 的 _conversation_of")


def to_run_error(error: Exception) -> RunError:
    """任务为什么失败。ModelError 带着自己的错误码；其余都是没料到的异常，换成 internal_error。

    客户端只看得到「服务内部错误」，所以没料到的异常要连同调用栈写进日志，否则没人知道哪里出了错。
    """
    raise unfinished(4, "runner/executor.py 的 to_run_error")
