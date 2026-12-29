"""有答案和没答案的问题，第一名的分数分不开。"""

import use_lesson  # noqa: F401
from vector_search import Passage, top_k

from kb import load_chunks, load_questions, load_vectors


def main() -> None:
    vectors, queries = load_vectors("chunks"), load_vectors("questions")
    chunks = {chunk.id: chunk for chunk in load_chunks()}
    passages = [Passage(key, c.kb_id, vectors[key]) for key, c in chunks.items() if c.live]
    rows = []
    # region top-scores
    for question in load_questions():
        if question.kb_id != "travel":
            continue
        ((chunk_id, score),) = top_k(queries[question.id], passages, 1, "travel")
        if chunk_id in question.relevant or not question.relevant:
            rows.append((score, bool(question.relevant), question.text, chunks[chunk_id].section))
    # endregion top-scores
    rows.sort(reverse=True)
    for score, answerable, text, section in rows:
        print(f"{score:.3f}　{'答对' if answerable else '没有答案'}　{text} → {section}")

    right = [score for score, answerable, *_ in rows if answerable]
    wrong = [score for score, answerable, *_ in rows if not answerable]
    for limit in (0.45, 0.5, 0.6):
        print(
            f"阈值 {limit}：{len(right)} 道答对的误拒 {sum(s < limit for s in right)} 道，"
            f"{len(wrong)} 道没有答案的放过 {sum(s >= limit for s in wrong)} 道"
        )


if __name__ == "__main__":
    main()
