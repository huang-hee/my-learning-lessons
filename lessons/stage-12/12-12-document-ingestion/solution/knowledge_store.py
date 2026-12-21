import sqlite3
from collections.abc import Callable
from contextlib import closing
from pathlib import Path
from typing import TypedDict

from documents import Chunk, build_index, parse_upload, split_text


class IndexBuildError(Exception):
    """构建索引时遇到可重试的失败。"""


class Citation(TypedDict):
    sourceId: str
    version: int
    chunkId: str
    start: int
    end: int
    quote: str
    title: str


BuildIndex = Callable[[list[Chunk]], dict[str, list[str]]]

SCHEMA = """
CREATE TABLE IF NOT EXISTS documents (
    source_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    title TEXT NOT NULL,
    original TEXT NOT NULL,
    published INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (source_id, version)
);
CREATE TABLE IF NOT EXISTS active_versions (
    source_id TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    FOREIGN KEY (source_id, version) REFERENCES documents (source_id, version)
);
CREATE TABLE IF NOT EXISTS chunks (
    source_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    chunk_id TEXT NOT NULL,
    start_offset INTEGER NOT NULL,
    end_offset INTEGER NOT NULL,
    PRIMARY KEY (source_id, version, chunk_id),
    FOREIGN KEY (source_id, version) REFERENCES documents (source_id, version)
);
CREATE TABLE IF NOT EXISTS postings (
    source_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    chunk_id TEXT NOT NULL,
    term TEXT NOT NULL,
    PRIMARY KEY (source_id, version, term, chunk_id),
    FOREIGN KEY (source_id, version, chunk_id) REFERENCES chunks (source_id, version, chunk_id)
);
"""


class Store:
    def __init__(self, path: Path):
        self.path = path
        with closing(self.connect()) as db:
            db.executescript(SCHEMA)

    def connect(self) -> sqlite3.Connection:
        db = sqlite3.connect(self.path, autocommit=True)
        db.execute("PRAGMA foreign_keys = ON")
        return db

    # #region upload
    def upload(self, source_id: str, title: str, body: bytes) -> int:
        original = parse_upload(body)
        with closing(self.connect()) as db:
            db.execute("BEGIN IMMEDIATE")
            (version,) = db.execute(
                "SELECT COALESCE(MAX(version), 0) + 1 FROM documents WHERE source_id = ?",
                (source_id,),
            ).fetchone()
            db.execute(
                "INSERT INTO documents(source_id, version, title, original) VALUES (?, ?, ?, ?)",
                (source_id, version, title, original),
            )
            db.execute("COMMIT")
        return int(version)

    # #endregion upload

    def original(self, source_id: str, version: int) -> str | None:
        with closing(self.connect()) as db:
            row = db.execute(
                "SELECT original FROM documents WHERE source_id = ? AND version = ?",
                (source_id, version),
            ).fetchone()
        return str(row[0]) if row else None

    def current_version(self, source_id: str) -> int | None:
        with closing(self.connect()) as db:
            row = db.execute(
                "SELECT version FROM active_versions WHERE source_id = ?", (source_id,)
            ).fetchone()
        return int(row[0]) if row else None

    # #region publish
    def publish(self, source_id: str, version: int, builder: BuildIndex = build_index) -> bool:
        original = self.original(source_id, version)
        if original is None:
            return False
        chunks = split_text(original)
        try:
            index = builder(chunks)
        except IndexBuildError:
            return False
        return self.commit_publication(source_id, version, chunks, index)

    # #endregion publish

    # #region commit-publication
    def commit_publication(
        self, source_id: str, version: int, chunks: list[Chunk], index: dict[str, list[str]]
    ) -> bool:
        key = (source_id, version)
        with closing(self.connect()) as db:
            db.execute("BEGIN IMMEDIATE")
            already_published = db.execute(
                "SELECT 1 FROM documents WHERE source_id = ? AND version >= ? AND published = 1",
                key,
            ).fetchone()
            if already_published:
                return False
            db.executemany(
                "INSERT INTO chunks VALUES (?, ?, ?, ?, ?)",
                [(*key, chunk.chunk_id, chunk.start, chunk.end) for chunk in chunks],
            )
            db.executemany(
                "INSERT INTO postings VALUES (?, ?, ?, ?)",
                [(*key, chunk_id, term) for term, ids in index.items() for chunk_id in ids],
            )
            db.execute(
                "UPDATE documents SET published = 1 WHERE source_id = ? AND version = ?", key
            )
            self.set_active(db, source_id, version)
            db.execute("COMMIT")
        return True

    # #endregion commit-publication

    def set_active(self, db: sqlite3.Connection, source_id: str, version: int) -> None:
        db.execute(
            "INSERT INTO active_versions VALUES (?, ?) "
            "ON CONFLICT (source_id) DO UPDATE SET version = excluded.version",
            (source_id, version),
        )

    # #region rollback
    def rollback(self, source_id: str, version: int) -> bool:
        with closing(self.connect()) as db:
            db.execute("BEGIN IMMEDIATE")
            published = db.execute(
                "SELECT published FROM documents WHERE source_id = ? AND version = ?",
                (source_id, version),
            ).fetchone()
            if not published or not published[0]:
                return False
            self.set_active(db, source_id, version)
            db.execute("COMMIT")
        return True

    # #endregion rollback

    # #region lookup
    def lookup(self, source_id: str, term: str) -> list[Citation]:
        with closing(self.connect()) as db:
            rows = db.execute(
                """
                SELECT a.version, p.chunk_id, c.start_offset, c.end_offset, d.original, d.title
                FROM active_versions a
                JOIN postings p USING (source_id, version)
                JOIN chunks c USING (source_id, version, chunk_id)
                JOIN documents d USING (source_id, version)
                WHERE a.source_id = ? AND p.term = ?
                ORDER BY c.start_offset
                """,
                (source_id, term.casefold()),
            ).fetchall()
        return [
            {
                "sourceId": source_id,
                "version": version,
                "chunkId": chunk_id,
                "start": start,
                "end": end,
                "quote": original[start:end],
                "title": title,
            }
            for version, chunk_id, start, end, original, title in rows
        ]

    # #endregion lookup
