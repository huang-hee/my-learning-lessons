"""同一个查询，ORDER BY 的写法决定能不能用上向量索引。要连接 pgvector。"""

import use_lesson  # noqa: F401
from pgvector_sql import SEARCH_SQL

from vector_db import SCHEMA, connect_or_exit

DISTANCE_FIRST = "ORDER BY embedding <=> %(query)s::vector, chunk_id"
SIMILARITY_FIRST = "ORDER BY similarity DESC, chunk_id"


def main() -> None:
    params = {"query": "[1,0]", "kb_id": "travel", "k": 3}
    with connect_or_exit() as db:
        db.execute(SCHEMA.replace("vector(512)", "vector(2)").encode())
        db.execute("CREATE INDEX chunks_hnsw ON chunks USING hnsw (embedding vector_cosine_ops)")
        # 空表默认走顺序扫描，关掉它才看得出这条语句能不能用上索引
        db.execute("SET enable_seqscan = off")
        assert DISTANCE_FIRST in SEARCH_SQL
        for title, order in (("按距离排", DISTANCE_FIRST), ("按相似度排", SIMILARITY_FIRST)):
            sql = SEARCH_SQL.replace(DISTANCE_FIRST, order)
            print(f"{title}：{order}")
            for row in db.execute(f"EXPLAIN (COSTS OFF) {sql}".encode(), params):
                print("   ", row[0])


if __name__ == "__main__":
    main()
