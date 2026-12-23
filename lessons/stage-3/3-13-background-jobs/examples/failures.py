"""限流、额度不足、模型拒绝，三种失败之后任务分别到了哪里。"""

import asyncio

from examples.support import (
    JobStore,
    PermanentFailure,
    TransientFailure,
    Worker,
    execute,
    fetch,
    run,
    temporary_url,
)

STATE = """
select status, attempts, coalesce(last_error, '无'),
  extract(epoch from run_at - clock_timestamp())::float
from jobs where id = %s
"""


# region classify
class RateLimited(TransientFailure):
    """429：现在太忙，过一会儿同样的请求就能成功。"""


class ContentRejected(PermanentFailure):
    """400：资料本身不合规，发多少次结果都一样。"""


class FakeModel:
    def __init__(self, *, busy: int = 0) -> None:
        self.calls = 0
        self.busy = busy

    async def summarize(self, document: str) -> str:
        self.calls += 1
        if self.calls <= self.busy:
            raise RateLimited("429 请求太频繁")
        if document == "违规内容":
            raise ContentRejected("400 资料不合规")
        return f"摘要 {document}"


# endregion classify


# region watch
async def watch(url: str, model: FakeModel, documents: list[str]) -> None:
    store = JobStore(url)
    job_id = await store.enqueue("alice", "ses_notes", documents)
    worker = Worker(store, model.summarize)
    while await worker.run_once(asyncio.Event()):
        status, attempts, error, wait = fetch(url, STATE, job_id)
        next_time = f"，{wait:.1f} 秒后再领" if status == "queued" else ""
        print(f"  第 {attempts} 次领取：{status}，错误 {error}{next_time}")
        # 示例不真等，把下次领取的时间拨到现在
        execute(url, "update jobs set run_at = now() where id = %s and status = 'queued'", job_id)
    print(f"  模型一共被调用 {model.calls} 次")


# endregion watch


async def main(url: str) -> None:
    print("限流两次，第三次成功")
    await watch(url, FakeModel(busy=2), ["A"])
    print("一直限流，次数用尽")
    await watch(url, FakeModel(busy=99), ["A"])
    print("余额只剩 1，资料有 3 篇")
    execute(url, "update quotas set remaining = 1")
    await watch(url, FakeModel(), ["A", "B", "C"])
    print("模型拒绝这份资料")
    execute(url, "update quotas set remaining = 10")
    await watch(url, FakeModel(), ["违规内容"])


if __name__ == "__main__":
    with temporary_url() as database_url:
        run(main(database_url))
