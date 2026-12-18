from dataclasses import dataclass

from agent_core.config import Config
from agent_core.db.transaction import Database
from agent_core.events.run_events import RunEvents
from agent_core.llm.chat_client import ChatClient
from agent_core.runner.active_runs import ActiveRuns


@dataclass(frozen=True, slots=True)
class ExecutorDeps:
    """执行一个任务要用到的东西。单独放一个文件，executor.py 和 tool_call.py 都引用它，
    不必互相导入（Python 的循环导入在运行时就会报错，不像 TypeScript 的类型导入会被擦掉）。"""

    config: Config
    db: Database
    events: RunEvents
    active_runs: ActiveRuns
    chat: ChatClient
