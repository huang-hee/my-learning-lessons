"""对比写一个事件的耗时：在事件循环里直接写，和交给单独的线程写。"""

import asyncio
import json
import sqlite3
import statistics
import time
from collections.abc import Awaitable, Callable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory

WRITES = 2000
DATA = json.dumps({"message_id": "msg_demo", "delta": "你好" * 20}, ensure_ascii=False)


def open_db(path: Path) -> sqlite3.Connection:
    db = sqlite3.connect(path, autocommit=True)
    db.execute("PRAGMA journal_mode = WAL")
    db.execute("CREATE TABLE runs (id TEXT PRIMARY KEY, last_seq INTEGER NOT NULL)")
    db.execute(
        "CREATE TABLE events (run_id TEXT, seq INTEGER, data TEXT, PRIMARY KEY (run_id, seq))"
    )
    db.execute("INSERT INTO runs VALUES ('run_demo', 0)")
    return db


def write_event(db: sqlite3.Connection) -> None:
    """和服务写事件的步骤一样：在一个事务里读序号、插入、更新。"""
    db.execute("BEGIN IMMEDIATE")
    seq = db.execute("SELECT last_seq FROM runs WHERE id = 'run_demo'").fetchone()[0] + 1
    db.execute("INSERT INTO events VALUES ('run_demo', ?, ?)", (seq, DATA))
    db.execute("UPDATE runs SET last_seq = ? WHERE id = 'run_demo'", (seq,))
    db.execute("COMMIT")


async def measure(write: Callable[[], Awaitable[None]]) -> str:
    samples: list[float] = []
    for _ in range(WRITES):
        started = time.perf_counter()
        await write()
        samples.append((time.perf_counter() - started) * 1000)
        # 模型的片段之间有间隔，线程每次都要重新唤醒
        await asyncio.sleep(0.001)
    p99 = statistics.quantiles(samples, n=100)[98]
    return f"中位数 {statistics.median(samples):.3f} ms，99% 的写入在 {p99:.3f} ms 以内"


async def main() -> None:
    loop = asyncio.get_running_loop()
    with (
        TemporaryDirectory(prefix="agent-write-") as directory,
        ThreadPoolExecutor(max_workers=1) as thread,
    ):
        here = open_db(Path(directory) / "here.db")

        async def write_here() -> None:
            write_event(here)

        print(f"各写 {WRITES} 个事件，每个事件一次提交")
        print(f"在事件循环里直接写：{await measure(write_here)}")
        here.close()

        # 连接只能在创建它的线程里用，所以打开、写入、关闭都交给同一个线程
        there = await loop.run_in_executor(thread, open_db, Path(directory) / "there.db")

        async def write_there() -> None:
            await loop.run_in_executor(thread, write_event, there)

        print(f"交给单独的线程写：{await measure(write_there)}")
        await loop.run_in_executor(thread, there.close)


if __name__ == "__main__":
    asyncio.run(main())
