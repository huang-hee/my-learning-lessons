"""不用模型的替身：把相邻两个字散列到固定的坐标上。只认字面，不懂意思。

uv run python examples/hash_embedding.py
"""

import re
from hashlib import blake2b
from math import sqrt

import use_lesson  # noqa: F401
from vector_search import Passage, cosine_similarity, top_k

from kb import load_chunks, load_questions, load_vectors

WORD = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
HAN = re.compile(r"[\u3400-\u9fff]+")
DIMENSIONS = 512


# region hash
def pieces(text: str) -> list[str]:
    """英文和编号整个保留，汉字取相邻两个：住宿标准 → 住宿、宿标、标准。"""
    text = text.casefold()
    found = WORD.findall(text)
    for run in HAN.findall(text):
        found += [run[i : i + 2] for i in range(len(run) - 1)] or [run]
    return found


def hash_embed(text: str) -> list[float]:
    vector = [0.0] * DIMENSIONS
    for piece in pieces(text):
        # 内置的 hash() 每次启动结果都不同，存进数据库的向量第二天就对不上了
        number = int.from_bytes(blake2b(piece.encode(), digest_size=8).digest(), "big")
        sign = 1 if number >> 63 else -1
        vector[number % DIMENSIONS] += sign
    length = sqrt(sum(value * value for value in vector))
    return [value / length for value in vector] if length else vector


# endregion hash


def main() -> None:
    chunks = [chunk for chunk in load_chunks() if chunk.kb_id == "travel" and chunk.live]
    names = {chunk.id: chunk.section for chunk in chunks}
    questions = load_questions()
    model_chunks, model_questions = load_vectors("chunks"), load_vectors("questions")
    by_model = [Passage(chunk.id, chunk.kb_id, model_chunks[chunk.id]) for chunk in chunks]
    by_hash = [Passage(chunk.id, chunk.kb_id, hash_embed(chunk.search_text)) for chunk in chunks]

    print("第 1 幕 · 意思一样、用字不同的两句话")
    left, right = "动车能坐哪种位子？", "高铁只可报销二等座。"
    print(f"  {left} 和 {right}")
    print(f"  共有的二字片段：{len(set(pieces(left)) & set(pieces(right)))} 个")
    print(f"  散列向量的相似度：{cosine_similarity(hash_embed(left), hash_embed(right)):.3f}")

    print("第 2 幕 · 同一个问题，两种向量各取前 3 条")
    for number in ("q04", "q10"):
        question = next(item for item in questions if item.id == number)
        print(f"  {question.text}")
        for title, query, passages in (
            ("散列", hash_embed(question.text), by_hash),
            ("模型", model_questions[number], by_model),
        ):
            hits = top_k(query, passages, 3, "travel")
            print(f"    {title}：" + "，".join(f"{names[key]} {score:.3f}" for key, score in hits))

    print("第 3 幕 · 有答案的问题里，正确的片段进了前 3 名的有几道")
    # region compare
    for kind in ("直接", "改写"):
        cases = [question for question in questions if question.kind == kind]
        by_text = {question.id: hash_embed(question.text) for question in cases}
        for title, queries, passages in (
            ("散列", by_text, by_hash),
            ("模型", model_questions, by_model),
        ):
            found = 0
            for question in cases:
                hits = top_k(queries[question.id], passages, 3, "travel")
                found += bool(question.relevant & {key for key, _ in hits})
            print(f"  {kind}：{title} {found}/{len(cases)}")
    # endregion compare


if __name__ == "__main__":
    main()
