CREATE TABLE sessions (
    id          TEXT PRIMARY KEY,
    owner       TEXT NOT NULL,              -- API Key 的 SHA-256，不存明文
    created_at  TEXT NOT NULL
);

CREATE TABLE runs (
    id              TEXT PRIMARY KEY,
    owner           TEXT NOT NULL,
    session_id      TEXT NOT NULL REFERENCES sessions(id),
    status          TEXT NOT NULL CHECK (status IN
        ('queued','running','waiting_approval','completed','failed','cancelled')),
    input           TEXT NOT NULL,
    output          TEXT,
    error           TEXT,                   -- 错误对象的 JSON
    last_seq        INTEGER NOT NULL DEFAULT 0,
    steps           INTEGER NOT NULL DEFAULT 0,
    idempotency_key TEXT,
    request_hash    TEXT NOT NULL,          -- 请求内容的哈希，判断同一个幂等键是不是同样的请求
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    ended_at        TEXT
);
CREATE UNIQUE INDEX runs_idempotency ON runs(owner, idempotency_key)
    WHERE idempotency_key IS NOT NULL;
-- 会话里最多一个未结束的任务：就算代码里漏了检查，数据库也不会收下第二个
CREATE UNIQUE INDEX runs_unfinished ON runs(session_id)
    WHERE status IN ('queued','running','waiting_approval');

CREATE TABLE events (
    run_id      TEXT NOT NULL REFERENCES runs(id),
    seq         INTEGER NOT NULL,
    type        TEXT NOT NULL,
    data        TEXT NOT NULL,              -- 载荷 JSON
    created_at  TEXT NOT NULL,
    PRIMARY KEY (run_id, seq)
) WITHOUT ROWID;

CREATE TABLE messages (
    position      INTEGER PRIMARY KEY AUTOINCREMENT,  -- 写入顺序
    id            TEXT NOT NULL UNIQUE,
    session_id    TEXT NOT NULL REFERENCES sessions(id),
    run_id        TEXT NOT NULL REFERENCES runs(id),
    role          TEXT NOT NULL CHECK (role IN ('user','assistant','tool')),
    content       TEXT NOT NULL,
    tool_call_id  TEXT,
    tool_name     TEXT,
    created_at    TEXT NOT NULL
);
CREATE INDEX messages_session ON messages(session_id, position);

CREATE TABLE tool_calls (
    id          TEXT PRIMARY KEY,           -- call_id，由服务生成
    run_id      TEXT NOT NULL REFERENCES runs(id),
    name        TEXT NOT NULL,
    arguments   TEXT NOT NULL,              -- 模型给的参数原文，不一定是合法 JSON；批准时改过就是改后的
    status      TEXT NOT NULL CHECK (status IN
        ('requested','waiting_approval','approved','rejected','completed','failed')),
    decision    TEXT CHECK (decision IN ('approve','reject')),
    result      TEXT,                       -- 交给模型的工具结果
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE INDEX tool_calls_run ON tool_calls(run_id);

CREATE TABLE notes (
    position    INTEGER PRIMARY KEY AUTOINCREMENT,    -- 写入顺序，分页用
    id          TEXT NOT NULL UNIQUE,
    owner       TEXT NOT NULL,
    run_id      TEXT NOT NULL REFERENCES runs(id),
    title       TEXT NOT NULL,
    content     TEXT NOT NULL,
    created_at  TEXT NOT NULL
);
CREATE INDEX notes_owner ON notes(owner, position);
