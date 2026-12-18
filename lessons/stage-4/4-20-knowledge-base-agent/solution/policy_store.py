"""SQLite 仓储，用知识库、文档和版本定位一份原文。"""

import sqlite3
from contextlib import closing
from pathlib import Path

from policy_docs import Document

CREATE_DOCUMENTS = """
CREATE TABLE IF NOT EXISTS documents (
    kb_id TEXT NOT NULL,
    doc_id TEXT NOT NULL,
    title TEXT NOT NULL,
    version INTEGER NOT NULL CHECK (version > 0),
    markdown TEXT NOT NULL,
    PRIMARY KEY (kb_id, doc_id, version)
)
"""


class Store:
    def __init__(self, path: Path) -> None:
        self.path = path
        with closing(self.connect()) as db:
            db.execute(CREATE_DOCUMENTS)

    def connect(self) -> sqlite3.Connection:
        return sqlite3.connect(self.path, autocommit=True)

    def put(self, document: Document) -> bool:
        """只接受高于当前版本的写入。"""
        with closing(self.connect()) as db:
            # 先拿写事务，再读版本；否则两次并发上传都可能认定自己更新。
            db.execute("BEGIN IMMEDIATE")
            current = db.execute(
                "SELECT MAX(version) FROM documents WHERE kb_id = ? AND doc_id = ?",
                (document.kb_id, document.doc_id),
            ).fetchone()
            if current is not None and current[0] is not None and document.version <= current[0]:
                db.execute("ROLLBACK")
                return False
            db.execute(
                "INSERT INTO documents (kb_id, doc_id, title, version, markdown) "
                "VALUES (?, ?, ?, ?, ?)",
                (
                    document.kb_id,
                    document.doc_id,
                    document.title,
                    document.version,
                    document.markdown,
                ),
            )
            db.execute("COMMIT")
        return True

    def current(self, kb_id: str) -> list[Document]:
        """一次查询只取目标知识库中每篇文档的最新版本。"""
        with closing(self.connect()) as db:
            rows = db.execute(
                """
                SELECT d.kb_id, d.doc_id, d.title, d.version, d.markdown
                FROM documents AS d
                WHERE d.kb_id = ? AND d.version = (
                    SELECT MAX(old.version)
                    FROM documents AS old
                    WHERE old.kb_id = d.kb_id AND old.doc_id = d.doc_id
                )
                ORDER BY d.doc_id
                """,
                (kb_id,),
            )
            return [Document(*row) for row in rows]

    def get(self, kb_id: str, doc_id: str, version: int) -> Document | None:
        """按显式版本保留旧回答的出处。"""
        with closing(self.connect()) as db:
            row = db.execute(
                """
                SELECT kb_id, doc_id, title, version, markdown
                FROM documents WHERE kb_id = ? AND doc_id = ? AND version = ?
                """,
                (kb_id, doc_id, version),
            ).fetchone()
        return Document(*row) if row is not None else None
