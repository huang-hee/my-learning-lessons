"""程序错误进了死信：从日志找原因，修好之后重投，从断点接着做。"""

import asyncio

import psycopg

from examples.support import JobStore, Worker, fetch, run, temporary_url

# region list
DEAD_LETTERS = """
select j.id, count(s.summary), count(*), j.last_error
from jobs j join job_steps s on s.job_id = j.id
where j.status = 'dead'
group by j.id order by j.finished_at
"""
# endregion list

# region requeue
REQUEUE = """
update jobs set status = 'queued', attempts = 0, run_at = now(),
  finished_at = null, last_error = null
where id = %s and status = 'dead'
"""
# endregion requeue


# region model
class Model:
    """第二篇的响应换了字段名，旧的解析代码没有跟上。"""

    def __init__(self) -> None:
        self.calls: list[str] = []
        self.fixed = False

    async def summarize(self, document: str) -> str:
        self.calls.append(document)
        name = "text" if document == "B" else "summary"
        response = {name: f"摘要 {document}"}
        if self.fixed:
            return response.get("summary") or response["text"]
        return response["summary"]


# endregion model


async def work(store: JobStore, model: Model) -> None:
    while await Worker(store, model.summarize).run_once(asyncio.Event()):
        pass


def show(url: str) -> None:
    with psycopg.connect(url) as conn:
        for job_id, finished, total, error in conn.execute(DEAD_LETTERS):
            print(f"  死信 {job_id}：完成 {finished}/{total} 篇，{error}")


async def main(url: str) -> None:
    store, model = JobStore(url), Model()
    job_id = await store.enqueue("alice", "ses_notes", ["A", "B", "C"])
    print("解析响应的代码有错", flush=True)
    await work(store, model)
    show(url)
    print(f"  模型调用：{model.calls}")

    print("修好代码，重投这个任务")
    model.fixed = True
    model.calls.clear()
    with psycopg.connect(url) as conn:
        conn.execute(REQUEUE, (job_id,))
    await work(store, model)
    status, result = fetch(url, "select status, result from jobs where id = %s", job_id)
    print(f"  {status}：{result.replace(chr(10), '、')}")
    print(f"  模型调用：{model.calls}")


if __name__ == "__main__":
    with temporary_url() as database_url:
        run(main(database_url))
