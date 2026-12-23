"""用临时库与两个消费者观测断点和重启。"""

import asyncio
import os
import sys
from collections.abc import Coroutine
from pathlib import Path
from tempfile import TemporaryDirectory

import psycopg
from lesson_kit import start_postgres, start_python

sys.path.insert(0, str(Path.cwd()))
from job_store import JobStore  # noqa: E402


def run[T](work: Coroutine[object, object, T]) -> T:
    """psycopg 的异步连接在 Windows 上要用 SelectorEventLoop。"""
    factory = asyncio.SelectorEventLoop if sys.platform == "win32" else None
    return asyncio.run(work, loop_factory=factory)


def seed(url: str) -> None:
    with psycopg.connect(url) as conn:
        conn.execute(Path("schema.sql").read_text())
        conn.execute("""
            insert into sessions values ('ses_notes', 'alice', '课程资料', now(), now());
            insert into quotas values ('alice', 5)
            """)


def describe(store: JobStore, job_id: int, url: str) -> None:
    progress = run(store.progress("alice", job_id))
    with psycopg.connect(url) as conn:
        remaining = conn.execute("select remaining from quotas").fetchone()
    if progress is None or remaining is None:
        print("进度尚未实现")
    else:
        print(f"进度 {progress.completed}/{progress.total}，{progress.status}，额度 {remaining[0]}")
        if progress.result is not None:
            print(f"汇总：{progress.result.replace(chr(10), '、')}")


def main(url: str, gate: str) -> None:
    seed(url)
    script = str(Path(__file__).parent / "examples" / "consumer.py")
    store = JobStore(url)
    job_id = run(store.enqueue("alice", "ses_notes", ["A", "B", "C"]))
    assert job_id is not None
    env: dict[str, str] = {"SUMMARY_TARGET": str(Path.cwd()), "SUMMARY_DATABASE": url}

    print("第一幕：消费者甲停在资料 B")
    with start_python(
        [script, "once", gate, "B"], env=env, ready=r"(?m)^开始资料 B$|^本次消费结束$"
    ) as first:
        for line in first.stdout.splitlines():
            if line.startswith("开始资料"):
                print(f"甲：{line}")
        if "开始资料 B" not in first.stdout:
            print("当前代码还不能提交第一篇，后续几幕需要逐篇提交才能观察。")
            return
        first.kill()
    describe(store, job_id, url)

    print("第二幕：模拟租约到期，消费者乙接手")
    with psycopg.connect(url) as conn:
        conn.execute(
            "update jobs set lease_until = now() - interval '1 second' where id = %s", (job_id,)
        )
    with start_python([script, "once", gate, "-"], env=env, ready=r"(?m)^本次消费结束$") as second:
        second.wait(15)
        for line in second.stdout.splitlines():
            if line.startswith("开始资料"):
                print(f"乙：{line}")
    describe(store, job_id, url)

    print("第三幕：最后一次租约到期，已有摘要仍能汇总")
    completed = run(store.enqueue("alice", "ses_notes", ["D"], max_attempts=1))
    assert completed is not None
    last_claim = run(store.claim())
    assert last_claim is not None
    run(store.commit_summary(last_claim, 0, "摘要 D"))
    with psycopg.connect(url) as conn:
        conn.execute(
            "update jobs set lease_until = now() - interval '1 second' where id = %s",
            (completed,),
        )
    with start_python([script, "once", gate, "-"], env=env, ready=r"(?m)^本次消费结束$") as third:
        third.wait(15)
        model_calls = sum(line.startswith("开始资料") for line in third.stdout.splitlines())
    print(f"恢复时模型调用 {model_calls} 次")
    describe(store, completed, url)

    print("第四幕：取消另一项等待中的任务")
    queued = run(store.enqueue("alice", "ses_notes", ["E"]))
    assert queued is not None
    cancelled = run(store.cancel("alice", queued))
    print(f"取消成功：{'是' if cancelled else '否'}")
    describe(store, queued, url)


if __name__ == "__main__":
    with TemporaryDirectory() as temp, start_postgres() as postgres:
        with postgres.create_database() as database:
            main(database.url, os.path.join(temp, "等待"))
