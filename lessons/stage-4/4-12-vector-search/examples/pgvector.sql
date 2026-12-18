BEGIN;

-- region setup
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TEMP TABLE lesson_passages (
    passage_id text COLLATE "C" PRIMARY KEY,
    embedding vector(2) NOT NULL CHECK (vector_norm(embedding) > 0)
);

INSERT INTO lesson_passages (passage_id, embedding) VALUES
    ('a-flight', '[3,4]'),
    ('b-hotel', '[4,3]'),
    ('c-train', '[2,0]'),
    ('d-rail', '[1,0]'),
    ('e-meal', '[0,1]');
-- endregion setup

\echo 第 1 幕 · 精确检索的前 3 条
-- region exact
SELECT passage_id,
       round((embedding <=> '[1,0]'::vector)::numeric, 3) AS distance,
       round((1 - (embedding <=> '[1,0]'::vector))::numeric, 3) AS similarity
FROM lesson_passages
ORDER BY embedding <=> '[1,0]'::vector, passage_id
LIMIT 3;
-- endregion exact

\echo 第 2 幕 · HNSW 索引怎样进入查询计划
-- region index
CREATE INDEX lesson_passages_hnsw
ON lesson_passages USING hnsw (embedding vector_cosine_ops);

-- 只为看清小表上的索引路径，降低顺序扫描的优先级。
SET LOCAL enable_seqscan = off;

EXPLAIN (COSTS OFF)
SELECT passage_id, 1 - (embedding <=> '[1,0]'::vector) AS similarity
FROM lesson_passages
ORDER BY embedding <=> '[1,0]'::vector
LIMIT 3;
-- endregion index

\echo 第 3 幕 · 比较候选预算与返回条数
-- region budget
SET LOCAL hnsw.ef_search = 1;

SELECT count(*) AS returned
FROM (
    SELECT passage_id
    FROM lesson_passages
    ORDER BY embedding <=> '[1,0]'::vector
    LIMIT 3
) AS nearest;
-- endregion budget

ROLLBACK;
