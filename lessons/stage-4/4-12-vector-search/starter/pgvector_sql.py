# region search
# 参数：query（查询向量的文本写法）、kb_id、k。返回两列：chunk_id、similarity
SEARCH_SQL = """
SELECT chunk_id, 0.0 AS similarity
FROM chunks
LIMIT 0
"""
# endregion search


# region publish
# 参数：kb_id、doc_id、version（要换上的版本）
PUBLISH_SQL = """
UPDATE chunks
SET live = live
"""
# endregion publish
