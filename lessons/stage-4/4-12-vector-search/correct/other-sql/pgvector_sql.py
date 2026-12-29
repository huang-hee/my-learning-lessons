SEARCH_SQL = """
WITH q AS (SELECT CAST(%(query)s AS vector) AS vec), ranked AS (
    SELECT chunk_id, embedding <=> q.vec AS distance
    FROM chunks, q
    WHERE live = true AND kb_id = %(kb_id)s
    ORDER BY distance ASC, chunk_id ASC
    LIMIT %(k)s
)
SELECT chunk_id, 1.0 - distance AS similarity
FROM ranked
ORDER BY distance, chunk_id
"""

PUBLISH_SQL = """
UPDATE chunks
SET live = CASE WHEN version = %(version)s THEN true ELSE false END
WHERE (kb_id, doc_id) IN (
    SELECT kb_id, doc_id
    FROM chunks
    WHERE kb_id = %(kb_id)s AND doc_id = %(doc_id)s AND version = %(version)s
)
"""
