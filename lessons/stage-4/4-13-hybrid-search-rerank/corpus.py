"""这节课用的数据：4.12 的差旅知识库、问题和向量，加上离线算好的重排分数。只用标准库。"""

import json
import sys
from collections.abc import Sequence
from pathlib import Path

LESSON = Path(__file__).resolve().parent
sys.path.append(str(LESSON.parent / "4-12-vector-search"))
sys.path.append(str(LESSON.parent / "4-12-vector-search" / "solution"))

from kb import load_chunks, load_questions, load_vectors  # noqa: E402
from vector_search import Passage, top_k  # noqa: E402

SCORES = LESSON / "data" / "rerank-scores.json"
KB_ID = "travel"
CHUNKS = {chunk.id: chunk for chunk in load_chunks() if chunk.live and chunk.kb_id == KB_ID}
DOCUMENTS = {chunk.id: chunk.search_text for chunk in CHUNKS.values()}
QUESTIONS = {question.id: question for question in load_questions() if question.kb_id == KB_ID}
VECTORS = load_vectors("chunks")
QUERIES = load_vectors("questions")
PASSAGES = [Passage(chunk.id, chunk.kb_id, VECTORS[chunk.id]) for chunk in CHUNKS.values()]


def vector_route(question_id: str, limit: int) -> list[str]:
    """4.12 的精确检索，只留下片段 ID。"""
    return [chunk_id for chunk_id, _ in top_k(QUERIES[question_id], PASSAGES, limit, KB_ID)]


# region offline
class OfflineReranker:
    """代替重排模型：同样的调用方式，分数从 data/rerank-scores.json 里查。"""

    def __init__(self) -> None:
        saved = json.loads(SCORES.read_text(encoding="utf-8"))
        self.scores: dict[tuple[str, str], float] = {}
        for question_id, row in saved["scores"].items():
            for chunk_id, score in zip(saved["chunks"], row, strict=True):
                pair = QUESTIONS[question_id].text, DOCUMENTS[chunk_id]
                self.scores[pair] = score

    def predict(self, pairs: Sequence[tuple[str, str]]) -> list[float]:
        return [self.scores[pair] for pair in pairs]


# endregion offline
