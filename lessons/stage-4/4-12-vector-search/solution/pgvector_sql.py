# region search
SEARCH_SQL = """
SELECT chunk_id, 1 - (embedding <=> %(query)s::vector) AS similarity
FROM chunks
WHERE kb_id = %(kb_id)s AND live
ORDER BY embedding <=> %(query)s::vector, chunk_id
LIMIT %(k)s
"""
# endregion search


# region publish
PUBLISH_SQL = """
UPDATE chunks
SET live = (version = %(version)s)
WHERE kb_id = %(kb_id)s
  AND doc_id = %(doc_id)s
  AND EXISTS (
      SELECT 1
      FROM chunks AS incoming
      WHERE incoming.kb_id = %(kb_id)s
        AND incoming.doc_id = %(doc_id)s
        AND incoming.version = %(version)s
  )
"""
# endregion publish
