"""1 万行向量上的索引实验：近似索引漏掉多少、快多少，加上过滤条件会怎样。

要连接 pgvector，地址放在环境变量 PGVECTOR_URL。所有数据写在临时表里，断开连接就没有了。
"""

import random
import time
from collections.abc import Sequence
from math import hypot
from statistics import mean, median

import psycopg
import use_lesson  # noqa: F401

from kb import load_questions, load_vectors
from vector_db import connect_or_exit, vector_text

ROWS = 10_000
KB_COUNT = 10
LIMIT = 10
type Connection = psycopg.Connection[tuple[object, ...]]


# region rows
def make_rows() -> list[tuple[int, str, str]]:
    """随机取两个真实的片段向量，按随机比例混合，再加一点噪声，凑出 1 万行。"""
    source = random.Random(412)
    vectors = list(load_vectors("chunks").values())
    rows = []
    for number in range(ROWS):
        left, right = source.sample(vectors, 2)
        share = source.random()
        noisy = [
            share * a + (1 - share) * b + source.gauss(0, 0.02)
            for a, b in zip(left, right, strict=True)
        ]
        length = hypot(*noisy)
        vector = vector_text(round(value / length, 5) for value in noisy)
        rows.append((number, f"kb-{number % KB_COUNT}", vector))
    return rows


# endregion rows


def fill(db: Connection, rows: Sequence[tuple[int, str, str]]) -> None:
    db.execute("CREATE TEMP TABLE items (id int PRIMARY KEY, kb_id text, embedding vector(512))")
    with db.cursor().copy("COPY items FROM STDIN") as copy:
        for row in rows:
            copy.write_row(row)
    db.execute("ANALYZE items")


def nearest(db: Connection, query: str, where: str = "") -> list[object]:
    sql = f"SELECT id FROM items {where} ORDER BY embedding <=> %s::vector LIMIT {LIMIT}"
    return [row[0] for row in db.execute(sql.encode(), (query,)).fetchall()]


# region measure
def measure(
    db: Connection, queries: Sequence[str], exact: Sequence[list[object]], where: str = ""
) -> str:
    recalls, times, counts = [], [], []
    for query, wanted in zip(queries, exact, strict=True):
        nearest(db, query, where)  # 先跑一次，把用到的数据页读进内存
        for _ in range(3):
            started = time.perf_counter()
            found = nearest(db, query, where)
            times.append((time.perf_counter() - started) * 1000)
        recalls.append(len(set(found) & set(wanted)) / LIMIT)
        counts.append(len(found))
    return f"召回 {mean(recalls):.3f}　返回 {mean(counts):4.1f} 行　中位数 {median(times):5.2f} ms"


# endregion measure


def build(db: Connection, sql: str) -> str:
    started = time.perf_counter()
    db.execute(sql.encode())
    return f"建索引 {time.perf_counter() - started:.1f} 秒"


def size(db: Connection, name: str) -> str:
    # 向量比较大，PostgreSQL 把它存在表的附属区里，pg_total_relation_size 才数得全
    row = db.execute(
        "SELECT pg_size_pretty(pg_total_relation_size(%s::regclass))", (name,)
    ).fetchone()
    return str(row[0]) if row else "未知"


HNSW = "CREATE INDEX items_hnsw ON items USING hnsw (embedding vector_cosine_ops)"


def main() -> None:
    questions = load_vectors("questions")
    queries = [vector_text(questions[question.id]) for question in load_questions()]
    with connect_or_exit() as db:
        fill(db, make_rows())
        exact = [nearest(db, query) for query in queries]
        print(f"第 1 幕 · {ROWS} 行，不建索引，逐行计算")
        print(f"  精确扫描　　　　　{measure(db, queries, exact)}")

        print("第 2 幕 · HNSW，默认 m = 16、ef_construction = 64")
        table = size(db, "items")
        print(f"  {build(db, HNSW)}，表 {table}，索引 {size(db, 'items_hnsw')}")
        # region ef
        for ef in (10, 40, 100, 200):
            db.execute(f"SET hnsw.ef_search = {ef}".encode())
            print(f"  ef_search = {ef:<3}　　{measure(db, queries, exact)}")
        # endregion ef
        db.execute("DROP INDEX items_hnsw")

        print("第 3 幕 · IVFFlat，lists = 10")
        ivfflat = "USING ivfflat (embedding vector_cosine_ops) WITH (lists = 10)"
        print(f"  {build(db, f'CREATE INDEX items_ivf ON items {ivfflat}')}")
        for probes in (1, 3, 10):
            db.execute(f"SET ivfflat.probes = {probes}".encode())
            print(f"  probes = {probes:<2}　　　　{measure(db, queries, exact)}")
        db.execute("DROP INDEX items_ivf")

        print("第 4 幕 · 只查 kb-3，它占全部行的一成")
        where = "WHERE kb_id = 'kb-3'"
        exact = [nearest(db, query, where) for query in queries]
        print(f"  精确扫描　　　　　{measure(db, queries, exact, where)}")
        db.execute("CREATE INDEX items_kb ON items (kb_id)")
        print(f"  kb_id 上的普通索引 {measure(db, queries, exact, where)}")
        db.execute("DROP INDEX items_kb")
        db.execute(HNSW)
        # 让规划器一定走向量索引，看清索引本身的表现
        db.execute("SET enable_seqscan = off")
        # region filter
        for title, setting in (
            ("ef_search = 40 ", "SET hnsw.ef_search = 40"),
            ("ef_search = 200", "SET hnsw.ef_search = 200"),
            ("40，迭代扫描　", "SET hnsw.ef_search = 40; SET hnsw.iterative_scan = strict_order"),
        ):
            db.execute(setting.encode())
            print(f"  {title}　　{measure(db, queries, exact, where)}")
        # endregion filter
        db.execute("SET hnsw.iterative_scan = off")
        db.execute("DROP INDEX items_hnsw")
        db.execute(f"{HNSW} {where}".encode())
        print(f"  只含 kb-3 的索引　{measure(db, queries, exact, where)}")


if __name__ == "__main__":
    main()
