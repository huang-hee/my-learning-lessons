"""在 PostgreSQL 里一条 SQL 做完两路检索和融合。需要 pgvector，地址放在 PGVECTOR_URL。"""

import use_lesson  # noqa: F401

from corpus import CHUNKS, DOCUMENTS, KB_ID, QUERIES, QUESTIONS, VECTORS, vector_route
from pipeline import scored_questions
from retrieval import bm25, fuse, tokenize
from vector_db import connect_or_exit, vector_text

# region table
TABLE = """
CREATE TEMP TABLE chunks (
  chunk_id  text COLLATE "C" PRIMARY KEY,
  kb_id     text NOT NULL,
  terms     tsvector NOT NULL,  -- 应用切好的词
  embedding vector(512) NOT NULL
);
CREATE INDEX ON chunks USING gin (terms);
"""
INSERT = """
INSERT INTO chunks VALUES (%(chunk_id)s, %(kb_id)s, array_to_tsvector(%(terms)s), %(vector)s)
"""
# endregion table

# region hybrid
HYBRID = """
WITH keyword AS (
  SELECT chunk_id, row_number() OVER (ORDER BY ts_rank(terms, q.words) DESC, chunk_id) AS place
  FROM chunks, (SELECT %(words)s::tsquery AS words) AS q
  WHERE kb_id = %(kb_id)s AND terms @@ q.words
  ORDER BY place
  LIMIT 20
), nearest AS (
  SELECT chunk_id, embedding <=> %(vector)s::vector AS distance
  FROM chunks
  WHERE kb_id = %(kb_id)s
  ORDER BY distance, chunk_id
  LIMIT 20
), routes AS (
  SELECT chunk_id, place FROM keyword
  UNION ALL
  SELECT chunk_id, row_number() OVER (ORDER BY distance, chunk_id) FROM nearest
)
SELECT chunk_id, sum(1.0 / (60 + place)) AS score
FROM routes
GROUP BY chunk_id
ORDER BY score DESC, chunk_id
LIMIT %(k)s
"""
# endregion hybrid


# region words
def any_word(text: str) -> str:
    """命中任意一个词就算：'住宿' | '每晚'。词里只有字母、数字、连字符和汉字，不会带引号。"""
    return " | ".join(f"'{word}'" for word in dict.fromkeys(tokenize(text)))


# endregion words


def main() -> None:
    with connect_or_exit() as connection:
        print("第 1 幕 · PostgreSQL 自带的分词")
        for text in ("Receipts were uploaded", "住宿凭发票报销", "TRAVEL-07"):
            row = connection.execute("SELECT to_tsvector('english', %s)::text", [text]).fetchone()
            print(f"  {text} → {row[0]}")

        connection.execute(TABLE)
        for chunk in CHUNKS.values():
            row = {
                "chunk_id": chunk.id,
                "kb_id": chunk.kb_id,
                "terms": sorted(set(tokenize(chunk.search_text))),
                "vector": vector_text(VECTORS[chunk.id]),
            }
            connection.execute(INSERT, row)

        print("第 2 幕 · 应用切好词，一条 SQL 查两路")
        same, overlap = 0, 0.0
        for question_id in scored_questions():
            text = QUESTIONS[question_id].text
            params = {
                "words": any_word(text),
                "vector": vector_text(QUERIES[question_id]),
                "kb_id": KB_ID,
                "k": 5,
            }
            found = [row[0] for row in connection.execute(HYBRID, params)]
            keyword = [chunk_id for chunk_id, _ in bm25(text, DOCUMENTS, 20)]
            ours = fuse([keyword, vector_route(question_id, 20)])[:5]
            same += found[0] == ours[0]
            overlap += len(set(found) & set(ours)) / 5
            if question_id == "q04":
                print(f"  {text}：{'，'.join(CHUNKS[chunk_id].section for chunk_id in found)}")
        total = len(scored_questions())
        print(f"  和 Python 版比：{total} 道题里第 1 名相同的 {same} 道", end="")
        print(f"，前 5 条平均重合 {overlap / total:.0%}")


if __name__ == "__main__":
    main()
