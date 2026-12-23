import json
import sqlite3
from collections.abc import Iterator, Sequence
from contextlib import closing, contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import cast
from uuid import uuid4

from ingestion import chunk_ranges
from models import (
    Chunk,
    Citation,
    Document,
    DocumentVersion,
    Plan,
    RetrievalResult,
    Scope,
    SearchResult,
    Version,
)
from plans import build_plan
from retrieval import RetrievalOutcome, retrieve_with_diagnostics
from validation import KnowledgeError, document_text, limited_text, not_found, positive_version

MAX_KNOWLEDGE_RESPONSE_BYTES = 8 * 1024 * 1024
MAX_SEARCH_ATTEMPTS = 3

SCHEMA = """
CREATE TABLE IF NOT EXISTS documents (
    source_id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    title TEXT NOT NULL,
    active_version INTEGER NOT NULL,
    UNIQUE (tenant_id, subject_id, workspace_id, title),
    FOREIGN KEY (source_id, active_version) REFERENCES versions (source_id, version)
        DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE IF NOT EXISTS versions (
    source_id TEXT NOT NULL REFERENCES documents (source_id),
    version INTEGER NOT NULL,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (source_id, version)
);

CREATE TABLE IF NOT EXISTS chunks (
    chunk_id TEXT PRIMARY KEY,
    source_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    start INTEGER NOT NULL,
    end INTEGER NOT NULL CHECK (end > start),
    FOREIGN KEY (source_id, version) REFERENCES versions (source_id, version),
    UNIQUE (source_id, version, start)
);

CREATE TABLE IF NOT EXISTS answers (
    answer_id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    citations TEXT NOT NULL
);
"""

CHUNK_SELECT = """
    SELECT d.source_id, d.title, v.version, v.text, c.chunk_id, c.start, c.end
    FROM documents d
    JOIN versions v ON v.source_id = d.source_id
    JOIN chunks c ON c.source_id = v.source_id AND c.version = v.version
    WHERE d.tenant_id = ? AND d.subject_id = ? AND d.workspace_id = ?
"""


class KnowledgeStore:
    def __init__(self, path: str | Path):
        self.path = path
        with closing(self._connect()) as connection:
            connection.execute("PRAGMA journal_mode = WAL")
            connection.executescript(SCHEMA)

    def _connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.path, timeout=5.0, isolation_level=None)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        return connection

    @contextmanager
    def _transaction(self, *, write: bool = False) -> Iterator[sqlite3.Connection]:
        with closing(self._connect()) as connection:
            with connection:
                # 写事务先拿锁，保证读取当前版本和决定下一版本是一个原子操作。
                connection.execute("BEGIN IMMEDIATE" if write else "BEGIN")
                yield connection

    def import_document(self, scope: Scope, title: str, text: str) -> Document:
        title = limited_text(title, "title", 80)
        text = document_text(text)
        with self._transaction(write=True) as connection:
            current = connection.execute(
                """
                SELECT d.source_id, v.text
                FROM documents d JOIN versions v
                    ON v.source_id = d.source_id AND v.version = d.active_version
                WHERE d.tenant_id = ? AND d.subject_id = ? AND d.workspace_id = ? AND d.title = ?
                """,
                (*scope.key, title),
            ).fetchone()
            if current is None:
                source_id = uuid4().hex
                version = 1
                connection.execute(
                    """
                    INSERT INTO documents
                        (source_id, tenant_id, subject_id, workspace_id, title, active_version)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (source_id, *scope.key, title, version),
                )
            else:
                source_id = str(current["source_id"])
                if current["text"] == text:
                    return self._documents(connection, scope, source_id)[0]
                row = connection.execute(
                    "SELECT MAX(version) AS latest FROM versions WHERE source_id = ?", (source_id,)
                ).fetchone()
                version = int(row["latest"]) + 1

            connection.execute(
                "INSERT INTO versions (source_id, version, text, created_at) VALUES (?, ?, ?, ?)",
                (
                    source_id,
                    version,
                    text,
                    datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
                ),
            )
            connection.executemany(
                "INSERT INTO chunks (chunk_id, source_id, version, start, end)"
                " VALUES (?, ?, ?, ?, ?)",
                (
                    (uuid4().hex, source_id, version, start, end)
                    for start, end in chunk_ranges(text)
                ),
            )
            connection.execute(
                "UPDATE documents SET active_version = ? WHERE source_id = ?", (version, source_id)
            )
            self._check_catalog_capacity(connection, scope)
            return self._documents(connection, scope, source_id)[0]

    def list_documents(self, scope: Scope) -> list[Document]:
        with self._transaction() as connection:
            return self._documents(connection, scope)

    def _check_catalog_capacity(self, connection: sqlite3.Connection, scope: Scope) -> None:
        counts = connection.execute(
            """
            SELECT count(DISTINCT d.source_id) AS documents, count(*) AS versions
            FROM documents d JOIN versions v ON v.source_id = d.source_id
            WHERE d.tenant_id = ? AND d.subject_id = ? AND d.workspace_id = ?
            """,
            scope.key,
        ).fetchone()
        # 标题最多 80 个字符，每个字符经 JSON 转义最多占 6 字节。
        # 值、键名和分隔符都计入上界，接近限制时才实际编码整个目录。
        if (
            64 + 640 * counts["documents"] + 128 * counts["versions"]
            <= MAX_KNOWLEDGE_RESPONSE_BYTES
        ):
            return
        documents = self._documents(connection, scope)
        for document in documents:
            # 回滚或切回新版时仍能装下，每个指针预留最新版本号所需的位数。
            document["activeVersion"] = document["versions"][-1]["version"]
        payload = json.dumps(
            {"documents": documents, "canWrite": False}, ensure_ascii=False, separators=(",", ":")
        ).encode("utf-8")
        if len(payload) > MAX_KNOWLEDGE_RESPONSE_BYTES:
            raise KnowledgeError(
                422, "invalid_request", "工作区文档版本目录已达响应容量上限", field="workspaceId"
            )

    def _documents(
        self, connection: sqlite3.Connection, scope: Scope, source_id: str | None = None
    ) -> list[Document]:
        documents: dict[str, Document] = {}
        rows = connection.execute(
            """
            SELECT d.source_id, d.title, d.active_version, v.version, v.created_at,
                (SELECT count(*) FROM chunks c
                    WHERE c.source_id = v.source_id AND c.version = v.version) AS chunk_count
            FROM documents d JOIN versions v ON v.source_id = d.source_id
            WHERE d.tenant_id = ? AND d.subject_id = ? AND d.workspace_id = ?
                AND (? IS NULL OR d.source_id = ?)
            ORDER BY d.rowid, v.version
            """,
            (*scope.key, source_id, source_id),
        )
        for row in rows:
            key = str(row["source_id"])
            if key not in documents:
                documents[key] = Document(
                    sourceId=key,
                    title=row["title"],
                    activeVersion=row["active_version"],
                    versions=[],
                )
            documents[key]["versions"].append(
                Version(
                    version=row["version"],
                    chunkCount=row["chunk_count"],
                    createdAt=row["created_at"],
                )
            )
        return list(documents.values())

    def get_document(self, scope: Scope, source_id: str, version: int) -> DocumentVersion:
        version = positive_version(version)
        with self._transaction() as connection:
            row = self._version(connection, scope, source_id, version)
            return DocumentVersion(
                sourceId=source_id, title=row["title"], version=version, text=row["text"]
            )

    def _version(
        self, connection: sqlite3.Connection, scope: Scope, source_id: str, version: int
    ) -> sqlite3.Row:
        row: sqlite3.Row | None = connection.execute(
            """
            SELECT d.title, v.text
            FROM documents d JOIN versions v ON v.source_id = d.source_id
            WHERE d.tenant_id = ? AND d.subject_id = ? AND d.workspace_id = ?
                AND d.source_id = ? AND v.version = ?
            """,
            (*scope.key, source_id, version),
        ).fetchone()
        if row is None:
            raise not_found()
        return row

    def rollback(self, scope: Scope, source_id: str, version: int) -> Document:
        version = positive_version(version)
        with self._transaction(write=True) as connection:
            self._version(connection, scope, source_id, version)
            connection.execute(
                "UPDATE documents SET active_version = ? WHERE source_id = ?", (version, source_id)
            )
            return self._documents(connection, scope, source_id)[0]

    def search(self, scope: Scope, question: str) -> SearchResult:
        result, _ = self.search_with_diagnostics(scope, question)
        return result

    def search_with_diagnostics(
        self, scope: Scope, question: str
    ) -> tuple[SearchResult, RetrievalOutcome]:
        question = limited_text(question, "question", 300)
        for _ in range(MAX_SEARCH_ATTEMPTS):
            # 扫描耗时随工作区的段落数增长，放在事务外。写锁全库共用，持锁扫描会挡住其他租户。
            chunks = self._active_chunks(scope)
            outcome = retrieve_with_diagnostics(question, chunks)
            result = outcome.result
            if result["status"] != "answered":
                if result["citations"]:
                    raise RuntimeError("拒答不能携带引用")
                return SearchResult(answerId=None, question=question, **result), outcome
            _check_citations(result["citations"], chunks)
            answer_id = self._save_answer(scope, question, result)
            if answer_id is not None:
                return SearchResult(answerId=answer_id, question=question, **result), outcome
        raise KnowledgeError(
            503, "upstream_unavailable", "文档正在更新，请稍后重新提问", retryable=True
        )

    def _active_chunks(self, scope: Scope) -> list[Chunk]:
        with self._transaction() as connection:
            rows = connection.execute(
                CHUNK_SELECT
                + """
                AND v.version = d.active_version ORDER BY d.rowid, c.start
                """,
                scope.key,
            )
            return [_chunk(row) for row in rows]

    def _save_answer(self, scope: Scope, question: str, result: RetrievalResult) -> str | None:
        """保存回答快照。扫描期间引用的文档换了生效版本时不保存，返回 None。"""
        with self._transaction(write=True) as connection:
            for citation in result["citations"]:
                document = connection.execute(
                    "SELECT active_version FROM documents WHERE source_id = ?",
                    (citation["sourceId"],),
                ).fetchone()
                if document is None or document["active_version"] != citation["version"]:
                    return None
            answer_id = uuid4().hex
            connection.execute(
                """
                INSERT INTO answers (
                    answer_id, tenant_id, subject_id, workspace_id, question, answer, citations
                )
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    answer_id,
                    *scope.key,
                    question,
                    result["answer"],
                    json.dumps(result["citations"], ensure_ascii=False),
                ),
            )
            return answer_id

    def plan(self, scope: Scope, answer_id: str, title: str) -> Plan:
        title = limited_text(title, "title", 80)
        with self._transaction() as connection:
            answer = connection.execute(
                """
                SELECT question, answer, citations
                FROM answers
                WHERE tenant_id = ? AND subject_id = ? AND workspace_id = ? AND answer_id = ?
                """,
                (*scope.key, answer_id),
            ).fetchone()
            if answer is None:
                raise not_found()
            citations = cast(list[Citation], json.loads(answer["citations"]))
            chunks = []
            for citation in citations:
                chunk = connection.execute(
                    CHUNK_SELECT + " AND c.chunk_id = ?",
                    (*scope.key, citation["chunkId"]),
                ).fetchone()
                if chunk is not None:
                    chunks.append(_chunk(chunk))
            _check_citations(citations, chunks)
            return build_plan(answer_id, answer["question"], answer["answer"], citations, title)


def _chunk(row: sqlite3.Row) -> Chunk:
    start, end = row["start"], row["end"]
    return Chunk(
        source_id=row["source_id"],
        title=row["title"],
        version=row["version"],
        chunk_id=row["chunk_id"],
        start=start,
        end=end,
        text=row["text"][start:end],
    )


def _check_citations(citations: list[Citation], chunks: Sequence[Chunk]) -> None:
    if not citations:
        raise RuntimeError("有依据的回答缺少引用")
    by_id = {chunk.chunk_id: chunk for chunk in chunks}
    for citation in citations:
        chunk = by_id.get(citation["chunkId"])
        start, end = citation["start"], citation["end"]
        if (
            chunk is None
            or citation["sourceId"] != chunk.source_id
            or citation["title"] != chunk.title
            or citation["version"] != chunk.version
            or not chunk.start <= start < end <= chunk.end
            or not citation["quote"].strip()
            or citation["quote"] != chunk.text[start - chunk.start : end - chunk.start]
        ):
            raise RuntimeError("引用与保存的原文不符")
