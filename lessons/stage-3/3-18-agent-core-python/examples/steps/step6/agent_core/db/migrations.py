from agent_core.db.transaction import Database, transaction

# region 建表
MIGRATIONS: tuple[str, ...] = (
    """
    CREATE TABLE sessions (
      id          TEXT PRIMARY KEY,
      owner       TEXT NOT NULL,              -- API Key 的 SHA-256，不存明文
      created_at  TEXT NOT NULL
    );

    CREATE TABLE runs (
      id              TEXT PRIMARY KEY,
      owner           TEXT NOT NULL,
      session_id      TEXT NOT NULL REFERENCES sessions(id),
      status          TEXT NOT NULL CHECK (status IN (
                        'queued','running','waiting_approval','completed','failed','cancelled')),
      input           TEXT NOT NULL,
      output          TEXT,
      error_code      TEXT,
      error_message   TEXT,
      error_details   TEXT,                   -- 错误附加信息的 JSON，如 retry_after
      last_seq        INTEGER NOT NULL DEFAULT 0,
      steps           INTEGER NOT NULL DEFAULT 0,
      idempotency_key TEXT,
      request_hash    TEXT,                   -- 请求内容的哈希，判断同一个幂等键是不是同样的请求
      created_at      TEXT NOT NULL,
      updated_at      TEXT NOT NULL,
      ended_at        TEXT
    );
    CREATE UNIQUE INDEX runs_idempotency ON runs(owner, idempotency_key)
      WHERE idempotency_key IS NOT NULL;
    CREATE INDEX runs_session ON runs(session_id);

    CREATE TABLE events (
      run_id      TEXT NOT NULL REFERENCES runs(id),
      seq         INTEGER NOT NULL,
      type        TEXT NOT NULL,
      data        TEXT NOT NULL,              -- 载荷 JSON
      created_at  TEXT NOT NULL,
      PRIMARY KEY (run_id, seq)
    );

    CREATE TABLE messages (
      id            TEXT PRIMARY KEY,
      session_id    TEXT NOT NULL REFERENCES sessions(id),
      run_id        TEXT NOT NULL REFERENCES runs(id),
      position      INTEGER NOT NULL,         -- 会话内顺序
      role          TEXT NOT NULL CHECK (role IN ('user','assistant','tool')),
      content       TEXT NOT NULL,
      tool_call_id  TEXT,
      tool_name     TEXT,
      created_at    TEXT NOT NULL,
      UNIQUE (session_id, position)
    );

    CREATE TABLE tool_calls (
      id            TEXT PRIMARY KEY,         -- call_id
      run_id        TEXT NOT NULL REFERENCES runs(id),
      name          TEXT NOT NULL,
      arguments     TEXT NOT NULL,            -- 模型给出的参数原文，不一定是合法 JSON
      status        TEXT NOT NULL CHECK (status IN (
                      'requested','waiting_approval','approved','rejected','completed','failed')),
      decision      TEXT CHECK (decision IN ('approve','reject')),
      result        TEXT,
      error_code    TEXT,
      created_at    TEXT NOT NULL,
      updated_at    TEXT NOT NULL
    );
    CREATE INDEX tool_calls_run ON tool_calls(run_id);

    CREATE TABLE notes (
      id          TEXT PRIMARY KEY,
      owner       TEXT NOT NULL,
      run_id      TEXT NOT NULL REFERENCES runs(id),
      title       TEXT NOT NULL,
      content     TEXT NOT NULL,
      created_at  TEXT NOT NULL
    );
    """,
    "CREATE INDEX notes_owner ON notes(owner);",
)


def migrate(db: Database) -> None:
    """每个版本一段 SQL，按顺序执行，执行到第几版记在 PRAGMA user_version 里。

    以后改表结构就在 MIGRATIONS 末尾追加，不改已有的版本。
    """
    (current,) = db.execute("PRAGMA user_version").fetchone()
    for version, sql in enumerate(MIGRATIONS[current:], start=current + 1):
        # 建表和更新版本号在同一个事务里：要么都完成，要么都没发生。
        # autocommit=True 时 executescript 不会先自动提交，所以能放进事务里
        with transaction(db):
            db.executescript(sql)
            # PRAGMA 不支持参数绑定，version 是这里算出的整数，可以直接拼接
            db.execute(f"PRAGMA user_version = {version}")


# endregion 建表
