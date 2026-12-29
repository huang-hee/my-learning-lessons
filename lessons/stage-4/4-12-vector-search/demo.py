"""用真实的嵌入向量检索差旅制度，再把同一次检索交给 SQL。"""

import importlib
import sys
from numbers import Number
from pathlib import Path
from types import ModuleType

from kb import Chunk, load_chunks, load_questions, load_vectors
from vector_db import (
    Database,
    DatabaseUnavailable,
    Params,
    Row,
    as_rows,
    failure,
    insert_chunks,
    open_database,
    vector_text,
)

CHUNKS = {chunk.id: chunk for chunk in load_chunks()}
VECTORS = load_vectors("chunks")
QUERIES = load_vectors("questions")
TEXTS = {question.id: question.text for question in load_questions()}


def load(name: str) -> ModuleType:
    sys.path.insert(0, str(Path.cwd()))
    try:
        return importlib.import_module(name)
    finally:
        sys.path.pop(0)


def label(chunk: Chunk) -> str:
    return f"{chunk.title} / {chunk.section}（{chunk.version}）"


def show(hits: list[tuple[str, float]]) -> None:
    for chunk_id, score in hits:
        chunk = CHUNKS[chunk_id]
        print(f"  {score:.3f}　{label(chunk)}　{chunk.text.splitlines()[0][:32]}")
    if not hits:
        print("  没有返回片段")


def run_sql(database: Database, name: str, sql: str, params: Params) -> list[Row]:
    try:
        return database.execute(sql, params)
    except Exception as error:
        sys.exit(f"\n第 4 幕没有跑完，{name} 运行失败：{failure(error)}")


def run_search(database: Database, sql: str, params: Params) -> list[Row]:
    hits = run_sql(database, "SEARCH_SQL", sql, params)
    for hit in hits:
        if len(hit) != 2 or hit[0] not in CHUNKS or not isinstance(hit[1], Number):
            sys.exit(
                "\n第 4 幕没有跑完，SEARCH_SQL 每行要返回两列，"
                f"依次是 chunk_id 和 similarity，实际：{str(hit)[:80]}"
            )
    return hits


def show_sql(queries: ModuleType) -> None:
    with open_database() as database:
        print(f"\n第 4 幕 · 用 SQL 查「{TEXTS['q04']}」，运行在 {database.name} 上")
        rows = as_rows(list(CHUNKS.values()), VECTORS)
        policy = {"kb_id": "travel", "doc_id": "travel/expense-policy"}
        for row in rows:
            if row["doc_id"] == policy["doc_id"]:
                row["live"] = row["version"] == "v1"
        insert_chunks(database, rows)
        params = {"query": vector_text(QUERIES["q04"]), "kb_id": "travel", "k": 2}
        for title, version in (("第 2 版已写入，还没有发布", None), ("发布第 2 版", "v2")):
            if version:
                changes = {**policy, "version": version}
                run_sql(database, "PUBLISH_SQL", queries.PUBLISH_SQL, changes)
            print(f" {title}")
            show(run_search(database, queries.SEARCH_SQL, params))


def main() -> None:
    search = load("vector_search")
    passages = [
        search.Passage(chunk.id, chunk.kb_id, VECTORS[chunk.id])
        for chunk in CHUNKS.values()
        if chunk.live
    ]

    print(f"第 1 幕 · {TEXTS['q10']}")
    show(search.top_k(QUERIES["q10"], passages, 3, "travel"))

    print(f"\n第 2 幕 · 「{TEXTS['q31']}」在两个知识库里各取前 2 条")
    for kb_id in ("finance", "travel"):
        print(f" {kb_id}")
        show(search.top_k(QUERIES["q31"], passages, 2, kb_id))

    print("\n第 3 幕 · 无法比较的向量，说明原因")
    for title, vector in (("全是 0", (0.0,) * 512), ("换成 768 维的模型", (0.1,) * 768)):
        try:
            search.top_k(vector, passages, 3, "travel")
        except ValueError as error:
            print(f"  {title} → {error}")
        else:
            print(f"  {title} → 没有报告错误")

    try:
        show_sql(load("pgvector_sql"))
    except DatabaseUnavailable as error:
        sys.exit(f"\n第 4 幕没有跑完：{error}")


if __name__ == "__main__":
    main()
