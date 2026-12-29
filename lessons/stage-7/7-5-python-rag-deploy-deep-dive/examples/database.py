"""数据库三问：有没有走索引、连接池被谁占着、两个人同时改一行。用标准库自带的 SQLite。"""

import asyncio
import sqlite3
import tempfile
import time
from pathlib import Path


# region index
def show_index(path: Path) -> None:
    query = "SELECT id FROM claims WHERE user_id = 42 AND status = 'pending'"
    with sqlite3.connect(path) as db:
        db.execute("CREATE TABLE claims (id INTEGER PRIMARY KEY, user_id INT, status TEXT)")
        rows = ((number % 5000, "pending" if number % 9 else "paid") for number in range(200_000))
        db.executemany("INSERT INTO claims (user_id, status) VALUES (?, ?)", rows)
        for title in ("没有索引", "建了 (user_id, status) 索引"):
            plan = db.execute(f"EXPLAIN QUERY PLAN {query}").fetchone()[3]
            started = time.perf_counter()
            for _ in range(20):
                db.execute(query).fetchall()
            spent = (time.perf_counter() - started) / 20 * 1000
            print(f"{title}：{plan}，每次 {spent:.3f} 毫秒")
            db.execute("CREATE INDEX IF NOT EXISTS by_user ON claims (user_id, status)")
    db.close()


# endregion index


# region pool
async def handle(pool: asyncio.Semaphore, *, hold_while_calling_model: bool) -> float:
    """查一次库 5 毫秒，请模型写回答 200 毫秒。返回等连接用了多久。"""
    started = time.monotonic()
    async with pool:
        waited = time.monotonic() - started
        await asyncio.sleep(0.005)
        if hold_while_calling_model:
            await asyncio.sleep(0.2)
    if not hold_while_calling_model:
        await asyncio.sleep(0.2)
    return waited


async def show_pool() -> None:
    for title, hold in [("等模型时占着连接", True), ("查完就还，再等模型", False)]:
        pool = asyncio.Semaphore(5)  # 连接池里有 5 个连接
        waits = await asyncio.gather(
            *(handle(pool, hold_while_calling_model=hold) for _ in range(20))
        )
        print(f"{title}：20 个请求里等连接最久的等了 {max(waits):.2f} 秒")


# endregion pool


# region lost-update
def show_lost_update(path: Path) -> None:
    with sqlite3.connect(path) as db:
        db.execute("CREATE TABLE budget (id INTEGER PRIMARY KEY, left_yuan INT)")
        db.execute("INSERT INTO budget VALUES (1, 1000)")
    db.close()
    read = "SELECT left_yuan FROM budget WHERE id = 1"
    first, second = sqlite3.connect(path), sqlite3.connect(path)
    seen = [db.execute(read).fetchone()[0] for db in (first, second)]  # 两个人都读到 1000
    for db, before, spend in zip((first, second), seen, (650, 480), strict=True):
        with db:
            db.execute("UPDATE budget SET left_yuan = ? WHERE id = 1", (before - spend,))
    print("读出来再写回去，1000 元批了 650 和 480，还剩：", first.execute(read).fetchone()[0])

    with first:
        first.execute("UPDATE budget SET left_yuan = 1000 WHERE id = 1")
    deduct = "UPDATE budget SET left_yuan = left_yuan - ? WHERE id = 1 AND left_yuan >= ?"
    for db, spend in ((first, 650), (second, 480)):
        with db:
            changed = db.execute(deduct, (spend, spend)).rowcount
        print(f"一条语句里比较并扣减 {spend} 元：", "批了" if changed else "余额不够，没有批")
    print("还剩：", first.execute(read).fetchone()[0])
    first.close()
    second.close()


# endregion lost-update

if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder:
        show_index(Path(folder) / "claims.db")
        asyncio.run(show_pool())
        show_lost_update(Path(folder) / "budget.db")
