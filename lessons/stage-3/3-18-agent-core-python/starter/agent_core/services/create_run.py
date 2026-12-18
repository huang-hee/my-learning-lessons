from dataclasses import dataclass

from pydantic import BaseModel

from agent_core.app import Core
from agent_core.store.runs import Run
from agent_core.todo import unfinished


class CreateRunBody(BaseModel):
    """POST /v1/runs 的请求体，其他字段忽略（Pydantic 默认 extra="ignore"）。

    第 2 步补上 input 的长度约束。
    """

    input: str
    session_id: str | None = None


@dataclass(frozen=True, slots=True)
class CreateRunResult:
    run: Run
    created: bool
    """False 表示幂等重放，返回的是已有的任务。"""


# region 发起任务
def create_run(
    core: Core, owner: str, body: CreateRunBody, idempotency_key: str | None
) -> CreateRunResult:
    """请求格式已由 FastAPI 按 CreateRunBody 校验过。

    这里按规格的顺序检查幂等键 → 会话归属 → 会话是否空闲，全部通过才创建。

    检查和写入放在同一个写事务里，而且中间没有 await：先检查、后插入之间要是能切到别的请求，
    两个并发请求可能都通过「会话空闲」检查，或者同一个幂等键都判断为「没用过」、第二个插入时撞上唯一索引。
    """
    raise unfinished(2, "services/create_run.py 的 create_run")


# endregion 发起任务
