"""在四个位置强制结束进程，看重启之后剩下什么、哪一篇付了两次费。"""

import os
from collections import Counter

from lesson_kit import start_python
from psycopg import AsyncConnection

from examples.support import LESSON, JobStore, execute, fetch, run, temporary_url

CHILD = str(LESSON / "examples" / "crash_child.py")
STATE = """
select j.status, j.attempts, count(p.summary), count(*)
from jobs as j join job_steps as p on p.job_id = j.id where j.id = %s group by j.id
"""


# region before-commit
async def crash_before_commit(url: str) -> None:
    conn = await AsyncConnection.connect(url)
    await JobStore(url).enqueue("alice", "ses_notes", ["A", "B"], conn=conn)
    await conn.close()  # 没有提交就断开，和进程在这里被结束一样


# endregion before-commit


def consume(url: str, where: str) -> list[str]:
    """启动一个消费者子进程。停在 where 就强制结束它，返回它调用模型的记录。"""
    env = {**os.environ, "SUMMARY_DATABASE": url}
    with start_python([CHILD, where], env=env, ready=r"停在这里|本次消费结束") as child:
        child.kill()
        return [line[-1] for line in child.stdout.splitlines() if line.startswith("调用模型")]


# region crash
def crash_at(url: str, where: str) -> None:
    execute(url, "update quotas set remaining = 10")
    job_id = run(JobStore(url).enqueue("alice", "ses_notes", ["A", "B"]))
    calls = consume(url, where)
    status, attempts, done, total = fetch(url, STATE, job_id)
    print(f"  被结束时：{status}，已保存 {done}/{total} 篇")
    # 省去等租约自然到期的时间
    execute(url, "update jobs set lease_until = now() where id = %s", job_id)
    calls += consume(url, "不停")
    status, attempts, done, total = fetch(url, STATE, job_id)
    (remaining,) = fetch(url, "select remaining from quotas")
    print(f"  重新领取后：{status}，已保存 {done}/{total} 篇，第 {attempts} 次领取")
    print(f"  模型调用：{dict(Counter(calls))}，扣了 {10 - remaining} 份额度")


# endregion crash


def main(url: str) -> None:
    print("① 入队的事务提交之前")
    run(crash_before_commit(url))
    print(f"  库里的任务：{fetch(url, 'select count(*) from jobs')[0]} 个")
    print("② 领取之后，调用模型之前")
    crash_at(url, "领取后")
    print("③ 模型返回 A 之后，提交之前")
    crash_at(url, "模型返回后")
    print("④ 两篇都提交之后，汇总之前")
    crash_at(url, "汇总前")


if __name__ == "__main__":
    with temporary_url() as database_url:
        main(database_url)
