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
        # TODO：按课文实现这一段。
        return False

    def current(self, kb_id: str) -> list[Document]:
        """一次查询只取目标知识库中每篇文档的最新版本。"""
        # TODO：按课文实现这一段。
        return []

    def get(self, kb_id: str, doc_id: str, version: int) -> Document | None:
        """按显式版本保留旧回答的出处。"""
        # TODO：按课文实现这一段。
        return None
