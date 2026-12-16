from dataclasses import dataclass
from typing import Annotated

from pydantic import BaseModel, Field

from agent_core.app import Core
from agent_core.clock import now
from agent_core.db.transaction import transaction
from agent_core.ids import new_id
from agent_core.services.idempotency import find_idempotent_replay, request_hash_of
from agent_core.store.messages import Message, insert_message
from agent_core.store.runs import Run, get_run, has_unfinished_run, insert_run
from agent_core.store.sessions import Session, find_session, insert_session
from agent_core.web.errors import ApiError, not_found


class CreateRunBody(BaseModel):
    """POST /v1/runs 的请求体，其他字段忽略（Pydantic 默认 extra="ignore"）。

    str 字段不会把 123 转成 "123"，所以「不是字符串」不用另外检查；长度按码点计。
    """

    input: Annotated[str, Field(min_length=1, max_length=8000)]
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
    db = core.db
    session_id = body.session_id
    request_hash = request_hash_of(body.input, session_id)

    with transaction(db):
        replay = find_idempotent_replay(db, owner, idempotency_key, request_hash)
        if replay is not None:
            return CreateRunResult(replay, created=False)
        if session_id is not None and find_session(db, session_id, owner) is None:
            raise not_found("会话")
        if session_id is not None and has_unfinished_run(db, session_id):
            raise ApiError(409, "session_busy", "这个会话还有未结束的任务")

        run_id, created_at = new_id("run"), now()
        if session_id is None:
            session_id = new_id("ses")
            insert_session(db, Session(id=session_id, owner=owner, created_at=created_at))
        insert_run(
            db,
            run_id=run_id,
            owner=owner,
            session_id=session_id,
            input=body.input,
            idempotency_key=idempotency_key,
            request_hash=request_hash,
            created_at=created_at,
        )
        message = Message(
            id=new_id("msg"),
            session_id=session_id,
            run_id=run_id,
            role="user",
            content=body.input,
            created_at=created_at,
        )
        insert_message(db, message)
        # 响应是创建那一刻的快照（queued）
        run = get_run(db, run_id)

    # 提交之后才交给执行器
    core.executor.start(run_id)
    return CreateRunResult(run, created=True)


# endregion 发起任务
