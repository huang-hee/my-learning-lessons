"""长期记忆：写入、检索、更新、过期、删除。用内存里的 SQLite，不联网。"""

import sqlite3

# region table
SCHEMA = """
create table memories (
    user_id text not null,
    name text not null,              -- 同一件事用同一个名字，新的覆盖旧的
    content text not null,
    source text not null,            -- 从哪句话来的，能查回去
    expires_at integer,              -- 空表示不过期
    primary key (user_id, name)
)
"""
# endregion table


# region memory
def remember(
    db: sqlite3.Connection,
    user_id: str,
    name: str,
    content: str,
    source: str,
    expires_at: int | None = None,
) -> None:
    db.execute(
        "insert into memories values (?, ?, ?, ?, ?) on conflict (user_id, name) do update set "
        "content = excluded.content, source = excluded.source, expires_at = excluded.expires_at",
        (user_id, name, content, source, expires_at),
    )


def recall(db: sqlite3.Connection, user_id: str, question: str, now: int) -> list[str]:
    """名字出现在问题里的，才放进上下文。"""
    rows = db.execute(
        "select content, source from memories where user_id = ? and instr(?, name) > 0 "
        "and (expires_at is null or expires_at > ?) order by name limit 3",
        (user_id, question, now),
    )
    return [f"{content}（来源 {source}）" for content, source in rows]


def forget(db: sqlite3.Connection, user_id: str, name: str) -> None:
    db.execute("delete from memories where user_id = ? and name = ?", (user_id, name))


# endregion memory


if __name__ == "__main__":
    db = sqlite3.connect(":memory:")
    db.execute(SCHEMA)
    remember(db, "u1", "收入", "收入一律看不含税的", "对话 12 第 3 条")
    remember(db, "u1", "周报", "周报发给王芳", "对话 15 第 1 条", expires_at=100)
    remember(db, "u2", "收入", "收入看含税的", "对话 9 第 2 条")
    print("问周报：", recall(db, "u1", "把上月收入写进周报", now=50))
    print("过期后：", recall(db, "u1", "把上月收入写进周报", now=200))
    remember(db, "u1", "收入", "收入一律看含税的", "对话 21 第 7 条")
    print("改口后：", recall(db, "u1", "上月收入多少", now=200))
    forget(db, "u1", "收入")
    print("删除后：", recall(db, "u1", "上月收入多少", now=200))
