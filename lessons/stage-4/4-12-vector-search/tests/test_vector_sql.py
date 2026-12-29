from collections.abc import Mapping
from math import isclose
from types import ModuleType
from typing import Any

import pytest
from lesson_kit import assert_equal, explain

from vector_db import Database, UnknownToStandIn, failure, insert_chunks, vector_text

DOC = "travel/expense-policy"


def wide(vector: tuple[float, ...]) -> str:
    """用例只写前两维，方便手算；后面补 0 到表要求的 512 维，余弦不变。"""
    return vector_text([*map(float, vector), *[0.0] * (512 - len(vector))])


def add(
    database: Database,
    chunk_id: str,
    vector: tuple[float, ...],
    *,
    doc_id: str = DOC,
    version: str = "v1",
    live: bool = True,
) -> None:
    row = {
        "chunk_id": chunk_id,
        "kb_id": doc_id.split("/")[0],
        "doc_id": doc_id,
        "version": version,
        "live": live,
        "content": chunk_id,
        "embedding": wide(vector),
    }
    insert_chunks(database, [row])


def run(database: Database, name: str, sql: object, params: Mapping[str, object]) -> list[Any]:
    assert isinstance(sql, str), explain(
        f"{name} 是一条 SQL 语句", expected="字符串", actual=type(sql).__name__
    )
    try:
        return database.execute(sql, params)
    except UnknownToStandIn as error:
        pytest.fail(
            explain(f"{name}：{error}", expected="替身能运行这条语句", actual=error.args[0]),
            pytrace=False,
        )
    except Exception as error:
        pytest.fail(
            explain(
                f"{name} 运行失败，用的是 {database.name}，传入的参数是 {', '.join(params)}",
                expected="语句能运行",
                actual=failure(error),
            ),
            pytrace=False,
        )


def search(
    database: Database, queries: ModuleType, *, k: int = 10, kb_id: str = "travel"
) -> list[tuple[str, float]]:
    params = {"query": wide((1, 0)), "kb_id": kb_id, "k": k}
    rows = run(database, "SEARCH_SQL", queries.SEARCH_SQL, params)
    for row in rows:
        assert len(row) == 2 and isinstance(row[0], str), explain(
            "SEARCH_SQL 每行返回两列，依次是 chunk_id 和 similarity",
            expected="两列",
            actual=row,
        )
    return [(row[0], float(row[1])) for row in rows]


def found(database: Database, queries: ModuleType, kb_id: str = "travel", k: int = 10) -> list[str]:
    return [chunk_id for chunk_id, _ in search(database, queries, kb_id=kb_id, k=k)]


def publish(database: Database, queries: ModuleType, doc_id: str, version: str) -> None:
    params = {"kb_id": doc_id.split("/")[0], "doc_id": doc_id, "version": version}
    run(database, "PUBLISH_SQL", queries.PUBLISH_SQL, params)


def test_search_order(database: Database, queries: ModuleType) -> None:
    """SEARCH_SQL 按余弦距离取最近的 k 条，返回片段 ID 和余弦相似度"""
    add(database, "z-same", (2, 0))
    add(database, "far", (-1, 0))
    add(database, "near", (4, 3))
    add(database, "a-same", (5, 0))
    hits = search(database, queries)
    expected = [("a-same", 1.0), ("z-same", 1.0), ("near", 0.8), ("far", -1.0)]
    assert_equal(
        "距离小的在前，距离相同时按 chunk_id 升序",
        expected=[chunk_id for chunk_id, _ in expected],
        actual=[chunk_id for chunk_id, _ in hits],
    )
    for (chunk_id, similarity), (_, wanted) in zip(hits, expected, strict=True):
        assert isclose(similarity, wanted, abs_tol=1e-6), explain(
            f"{chunk_id} 的 similarity 是 1 减去余弦距离", expected=wanted, actual=similarity
        )
    assert_equal(
        "k=2 时只取前两条",
        expected=["a-same", "z-same"],
        actual=[chunk_id for chunk_id, _ in search(database, queries, k=2)],
    )
    if database.is_pgvector:
        check_index(database, queries)


def check_index(database: Database, queries: ModuleType) -> None:
    """只有真的 pgvector 才查：ORDER BY 的写法能不能用上向量索引。"""
    params = {"query": wide((1, 0)), "kb_id": "travel", "k": 2}
    database.execute("CREATE INDEX grade_hnsw ON chunks USING hnsw (embedding vector_cosine_ops)")
    # 几行数据的小表默认不走索引，关掉顺序扫描才看得出能不能走
    database.execute("SET enable_seqscan = off")
    try:
        plan = run(database, "SEARCH_SQL", f"EXPLAIN (COSTS OFF) {queries.SEARCH_SQL}", params)
    finally:
        database.execute("RESET enable_seqscan")
        database.execute("DROP INDEX grade_hnsw")
    lines = [str(row[0]).strip() for row in plan]
    assert any("grade_hnsw" in line for line in lines), explain(
        "这条语句用不上向量索引，数据多了会逐行计算。ORDER BY 的第一项要直接写距离，从小到大",
        expected="执行计划里出现 Index Scan using grade_hnsw",
        actual=" / ".join(lines),
    )


def test_search_scope(database: Database, queries: ModuleType) -> None:
    """SEARCH_SQL 只查指定知识库里正在使用的版本"""
    add(database, "old", (1, 0), version="v1", live=False)
    add(database, "current", (4, 3), version="v2")
    add(database, "finance", (1, 0), doc_id="finance/expense-policy")
    assert_equal(
        "travel 库里：旧版更像也不能出现，finance 库的不能混进来",
        expected=["current"],
        actual=found(database, queries),
    )
    assert_equal(
        "k=1 时，更像的旧版和 finance 库片段不能占掉唯一的名额",
        expected=["current"],
        actual=found(database, queries, k=1),
    )
    assert_equal(
        "同一条语句换成 finance 库",
        expected=["finance"],
        actual=found(database, queries, "finance"),
    )


def test_publish_switch(database: Database, queries: ModuleType) -> None:
    """PUBLISH_SQL 让指定版本生效，旧版退出检索但不删除，别的文档不受影响"""
    add(database, "v1-lodging", (1, 0), version="v1")
    add(database, "v1-deadline", (1, 1), version="v1")
    add(database, "v2-lodging", (1, 0), version="v2", live=False)
    add(database, "train", (0, 1), doc_id="travel/transport-policy")
    add(database, "finance", (1, 0), doc_id="finance/expense-policy")
    publish(database, queries, DOC, "v2")
    assert_equal(
        "换上 v2 之后，只能查到 v2 的片段，另一份文档 train 照常能查到",
        expected=["v2-lodging", "train"],
        actual=found(database, queries),
    )
    assert_equal(
        "别的知识库不受影响", expected=["finance"], actual=found(database, queries, "finance")
    )
    publish(database, queries, DOC, "v1")
    assert_equal(
        "新版有问题要能退回去：再把 v1 换上来，旧版的行必须还在",
        expected=["v1-lodging", "v1-deadline", "train"],
        actual=found(database, queries),
    )


def test_publish_missing(database: Database, queries: ModuleType) -> None:
    """要换的版本还没写入时，正在使用的版本保持不变"""
    add(database, "v1-lodging", (1, 0), version="v1")
    add(database, "other", (0, 1), doc_id="travel/transport-policy", version="v3", live=False)
    publish(database, queries, DOC, "v3")
    assert_equal(
        "expense-policy 没有 v3。直接把 live 改成 version = 'v3'，整份制度都查不到了",
        expected=["v1-lodging"],
        actual=found(database, queries),
    )
