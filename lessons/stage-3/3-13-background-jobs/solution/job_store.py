"""摘要任务的 PostgreSQL 队列。jobs 的字段、认领和租约沿用 2.13。"""

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal
from uuid import uuid4

from psycopg import AsyncConnection, Error
from psycopg.rows import TupleRow, class_row, scalar_row
from psycopg.types.json import Jsonb

Status = Literal["queued", "running", "done", "dead", "cancelled"]


@dataclass(frozen=True)
class Job:
    id: int
    lease_token: str
    attempts: int
    max_attempts: int


@dataclass(frozen=True)
class Document:
    position: int
    document: str


@dataclass(frozen=True)
class Progress:
    status: Status
    completed: int
    total: int
    result: str | None


class TransientFailure(Exception):
    """过一会儿再试就可能成功的失败，例如模型服务限流、返回 5xx。"""


class PermanentFailure(Exception):
    """重试也不会成功的失败，例如模型明确拒绝了这份资料。"""


class InsufficientQuota(PermanentFailure):
    """余额不够扣这一篇。"""


class JobStore:
    def __init__(self, url: str, *, lease_seconds: float = 15.0) -> None:
        self.url = url
        self.lease_seconds = lease_seconds

    # region enqueue
    async def enqueue(
        self,
        owner_id: str,
        session_id: str,
        documents: Sequence[str],
        *,
        max_attempts: int = 3,
        conn: AsyncConnection[TupleRow] | None = None,
    ) -> int | None:
        """传入 conn 时，任务和调用方在这条连接上的其他写入一起提交。"""
        if conn is None:
            async with await AsyncConnection.connect(self.url) as own:
                return await self.enqueue(
                    owner_id, session_id, documents, max_attempts=max_attempts, conn=own
                )
        async with conn.cursor(row_factory=scalar_row) as cur:
            await cur.execute(
                """
                insert into jobs (kind, payload, max_attempts, run_at, created_at)
                select 'summary', %s, %s, clock_timestamp(), clock_timestamp()
                from sessions where id = %s and owner_id = %s
                returning id
                """,
                (Jsonb({"session_id": session_id}), max_attempts, session_id, owner_id),
            )
            job_id: int | None = await cur.fetchone()
        if job_id is not None:
            async with conn.cursor() as steps:
                await steps.executemany(
                    "insert into job_steps (job_id, position, document) values (%s, %s, %s)",
                    [(job_id, position, text) for position, text in enumerate(documents)],
                )
        return job_id

    # endregion enqueue

    # region settle-exhausted
    async def settle_exhausted(self, conn: AsyncConnection[TupleRow]) -> None:
        async with conn.cursor(row_factory=scalar_row) as cur:
            await cur.execute("""
                select id from jobs
                where kind = 'summary' and status = 'running'
                  and lease_until <= clock_timestamp() and attempts >= max_attempts
                for update skip locked
                """)
            expired: list[int] = await cur.fetchall()
        if not expired:
            return
        await conn.execute(
            """
            with summaries as (
                select j.id, count(p.position) = count(p.summary) as ready,
                  coalesce(string_agg(p.summary, E'\\n' order by p.position), '') as result
                from jobs as j left join job_steps as p on j.id = p.job_id
                where j.id = any(%s) group by j.id
            )
            update jobs as j set status = case when s.ready then 'done' else 'dead' end,
              result = case when s.ready then s.result end,
              lease_token = null, lease_until = null, finished_at = clock_timestamp(),
              last_error = case when s.ready then j.last_error else '租约到期' end
            from summaries as s where j.id = s.id
            """,
            (expired,),
        )

    # endregion settle-exhausted

    async def claim(self) -> Job | None:
        async with await AsyncConnection.connect(self.url) as conn:
            await self.settle_exhausted(conn)
            async with conn.cursor(row_factory=class_row(Job)) as cur:
                await cur.execute(
                    """
                    with candidate as (
                        select id from jobs
                        where kind = 'summary' and attempts < max_attempts
                          and ((status = 'queued' and run_at <= clock_timestamp())
                            or (status = 'running' and lease_until <= clock_timestamp()))
                        order by priority desc, run_at, id
                        limit 1 for update skip locked
                    )
                    update jobs set status = 'running', attempts = attempts + 1,
                      lease_token = %s, lease_until = clock_timestamp() + %s * interval '1 second'
                    from candidate where jobs.id = candidate.id
                    returning jobs.id, lease_token, attempts, max_attempts
                    """,
                    (uuid4().hex, self.lease_seconds),
                )
                return await cur.fetchone()

    async def next_document(self, job_id: int) -> Document | None:
        async with await AsyncConnection.connect(self.url) as conn:
            async with conn.cursor(row_factory=class_row(Document)) as cur:
                await cur.execute(
                    """
                    select position, document from job_steps where job_id = %s and summary is null
                    order by position limit 1
                    """,
                    (job_id,),
                )
                return await cur.fetchone()

    async def can_charge(self, job: Job) -> bool:
        """调用模型之前看一眼余额。真正扣费仍以 commit_summary 里的那条 update 为准。"""
        async with await AsyncConnection.connect(self.url) as conn:
            cur = await conn.execute(
                """
                select 1 from jobs as j join sessions as s on s.id = j.payload->>'session_id'
                join quotas as q on q.user_id = s.owner_id
                where j.id = %s and q.remaining > 0
                """,
                (job.id,),
            )
            return cur.rowcount == 1

    async def lock_lease(self, conn: AsyncConnection[TupleRow], job: Job) -> bool:
        await conn.execute("select id from jobs where id = %s for update", (job.id,))
        cur = await conn.execute(
            """
            select id from jobs where id = %s and status = 'running'
              and lease_token = %s and lease_until > clock_timestamp()
            """,
            (job.id, job.lease_token),
        )
        return cur.rowcount == 1

    # region commit-summary
    async def commit_summary(self, job: Job, position: int, summary: str) -> bool:
        async with await AsyncConnection.connect(self.url) as conn:
            if not await self.lock_lease(conn, job):
                return False
            saved = await conn.execute(
                """
                update job_steps set summary = %s
                where job_id = %s and position = %s and summary is null
                """,
                (summary, job.id, position),
            )
            if saved.rowcount == 0:
                return True
            charged = await conn.execute(
                """
                update quotas as q set remaining = remaining - 1
                from jobs as j join sessions as s on s.id = j.payload->>'session_id'
                where j.id = %s and q.user_id = s.owner_id and q.remaining > 0
                """,
                (job.id,),
            )
            if charged.rowcount != 1:
                raise InsufficientQuota("额度不足")
            return True

    # endregion commit-summary

    async def finish(self, job: Job) -> bool:
        async with await AsyncConnection.connect(self.url) as conn:
            if not await self.lock_lease(conn, job):
                return False
            return await self.finish_ready(conn, job.id)

    async def finish_ready(self, conn: AsyncConnection[TupleRow], job_id: int) -> bool:
        cur = await conn.execute(
            """
            update jobs set status = 'done', lease_token = null, lease_until = null,
              finished_at = clock_timestamp(), result = coalesce((
                select string_agg(summary, E'\\n' order by position)
                from job_steps where job_id = jobs.id
              ), '')
            where id = %s and not exists (
                select 1 from job_steps where job_id = jobs.id and summary is null
            )
            """,
            (job_id,),
        )
        return cur.rowcount == 1

    # region progress
    async def progress(self, owner_id: str, job_id: int) -> Progress | None:
        async with await AsyncConnection.connect(self.url) as conn:
            async with conn.cursor(row_factory=class_row(Progress)) as cur:
                await cur.execute(
                    """
                    select j.status, count(p.summary) as completed,
                      count(p.position) as total, j.result
                    from jobs as j join sessions as s on s.id = j.payload->>'session_id'
                    left join job_steps as p on p.job_id = j.id
                    where j.kind = 'summary' and j.id = %s and s.owner_id = %s
                    group by j.id
                    """,
                    (job_id, owner_id),
                )
                return await cur.fetchone()

    # endregion progress

    # region renew
    async def renew(self, job: Job) -> bool:
        async with await AsyncConnection.connect(self.url) as conn:
            if not await self.lock_lease(conn, job):
                return False
            await conn.execute(
                "update jobs set lease_until = clock_timestamp() + %s * interval '1 second' "
                "where id = %s",
                (self.lease_seconds, job.id),
            )
            return True

    # endregion renew

    async def fail(self, job: Job, error: str, *, retry_after: float | None) -> bool:
        """retry_after 是几秒后允许再领取。传 None 表示不再重试，直接标为死信。"""
        dead = retry_after is None or job.attempts >= job.max_attempts
        async with await AsyncConnection.connect(self.url) as conn:
            if not await self.lock_lease(conn, job):
                return False
            if dead:
                try:
                    async with conn.transaction():
                        if await self.finish_ready(conn, job.id):
                            return True
                except Error:
                    # 汇总失败只回滚到保存点，下面仍可记录死信。
                    pass
            await conn.execute(
                """
                update jobs set status = %s, last_error = %s,
                  lease_token = null, lease_until = null,
                  finished_at = case when %s then clock_timestamp() end,
                  run_at = clock_timestamp() + %s * interval '1 second'
                where id = %s
                """,
                ("dead" if dead else "queued", error, dead, retry_after or 0, job.id),
            )
            return True

    # region release
    async def release(self, job: Job) -> bool:
        async with await AsyncConnection.connect(self.url) as conn:
            if not await self.lock_lease(conn, job):
                return False
            await conn.execute(
                """
                update jobs set status = 'queued', attempts = attempts - 1,
                  run_at = clock_timestamp(), lease_token = null, lease_until = null where id = %s
                """,
                (job.id,),
            )
            return True

    # endregion release

    # region cancel
    async def cancel(self, owner_id: str, job_id: int) -> bool:
        async with await AsyncConnection.connect(self.url) as conn:
            cur = await conn.execute(
                """
                update jobs as j set status = 'cancelled', finished_at = clock_timestamp(),
                  lease_token = null, lease_until = null
                from sessions as s
                where s.id = j.payload->>'session_id' and s.owner_id = %s
                  and j.kind = 'summary' and j.id = %s and j.status in ('queued', 'running')
                """,
                (owner_id, job_id),
            )
            return cur.rowcount == 1

    # endregion cancel
