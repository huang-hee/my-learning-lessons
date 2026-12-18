"""对比一次读完和分批补发时，事件循环能否及时运行其他协程。"""

import asyncio
import json
import sqlite3
import statistics
import time
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

EVENTS = 20_000
READERS = 5
PROBE_INTERVAL = 0.020


def prepare(db: sqlite3.Connection) -> None:
    db.execute("CREATE TABLE events (seq INTEGER PRIMARY KEY, data TEXT NOT NULL)")
    data = json.dumps({"message_id": "msg_demo", "delta": "你好" * 20})
    db.executemany(
        "INSERT INTO events VALUES (?, ?)", ((seq, data) for seq in range(1, EVENTS + 1))
    )
    db.commit()


async def replay(db: sqlite3.Connection, batch_size: int) -> int:
    after = 0
    while rows := db.execute(
        "SELECT seq, data FROM events WHERE seq > ? ORDER BY seq LIMIT ?", (after, batch_size)
    ).fetchall():
        for _, data in rows:
            json.loads(data)
        after = int(rows[-1][0])
        if batch_size < EVENTS:
            await asyncio.sleep(0)
    return after


async def probe(ready: asyncio.Event, finished: asyncio.Event) -> float:
    previous = time.perf_counter()
    maximum = 0.0
    ready.set()
    while not finished.is_set():
        await asyncio.sleep(PROBE_INTERVAL)
        current = time.perf_counter()
        maximum = max(maximum, current - previous)
        previous = current
    return maximum * 1000


async def measure(db: sqlite3.Connection, batch_size: int) -> float:
    ready, finished = asyncio.Event(), asyncio.Event()
    async with asyncio.TaskGroup() as group:
        sampling = group.create_task(probe(ready, finished))
        await ready.wait()
        readers = [group.create_task(replay(db, batch_size)) for _ in range(READERS)]
        for reader in readers:
            assert await reader == EVENTS
        finished.set()
    return sampling.result()


async def main() -> None:
    print("同一个 SQLite 连接，5 个协程各补发 2 万条事件")
    with (
        TemporaryDirectory(prefix="agent-replay-") as directory,
        closing(sqlite3.connect(Path(directory) / "events.db")) as db,
    ):
        prepare(db)
        for label, batch_size in [("一次取完", EVENTS), ("每批 500 条", 500), ("每批 100 条", 100)]:
            samples = [await measure(db, batch_size) for _ in range(3)]
            print(
                f"{label}：相邻两次探针的最大间隔，三轮中位数 {statistics.median(samples):.0f} ms"
            )


if __name__ == "__main__":
    asyncio.run(main())
