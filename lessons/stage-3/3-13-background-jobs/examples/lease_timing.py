"""租约 3 秒，模型要 5 秒，中间有一次续租没成功：心跳间隔不同，结果不同。"""

import asyncio
import logging

from psycopg import OperationalError

from examples.support import Job, JobStore, Worker, execute, fetch, run, temporary_url


# region flaky
class FlakyStore(JobStore):
    """第一次续租时数据库连不上，之后恢复正常。"""

    renewals = 0

    async def renew(self, job: Job) -> bool:
        self.renewals += 1
        if self.renewals == 1:
            print("  第 1 次续租：数据库连不上")
            raise OperationalError
        kept = await super().renew(job)
        print(f"  第 {self.renewals} 次续租：{'成功' if kept else '租约已经到期'}")
        return kept


# endregion flaky


# region attempt
async def attempt(url: str, heartbeat: float) -> None:
    async def slow(document: str) -> str:
        try:
            await asyncio.sleep(5)
        except asyncio.CancelledError:
            print("  模型还没返回就被取消，这次调用白付了")
            raise
        return f"摘要 {document}"

    store = FlakyStore(url, lease_seconds=3)
    job_id = await store.enqueue("alice", "ses_notes", ["A"])
    await Worker(store, slow, heartbeat=heartbeat).run_once(asyncio.Event())
    print(f"  任务状态：{fetch(url, 'select status from jobs where id = %s', job_id)[0]}")


# endregion attempt


async def main(url: str) -> None:
    for heartbeat in (2.0, 0.9):
        print(f"租约 3 秒，每 {heartbeat} 秒续一次")
        await attempt(url, heartbeat)
        execute(url, "delete from jobs")


if __name__ == "__main__":
    logging.disable()
    with temporary_url() as database_url:
        run(main(database_url))
