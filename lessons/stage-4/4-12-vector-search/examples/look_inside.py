"""看一条真实的嵌入向量，再看查询加不加前缀有多大差别。"""

from math import hypot

import use_lesson  # noqa: F401
from vector_search import Passage, top_k

from kb import load_chunks, load_questions, load_vectors


def main() -> None:
    questions = [q for q in load_questions() if q.kb_id == "travel" and q.relevant]
    vectors = load_vectors("chunks")
    vector = load_vectors("questions")["q10"]
    print("动车能坐哪种位子？")
    print(f"  {len(vector)} 个数，前 5 个：{[round(value, 3) for value in vector[:5]]}")
    print(f"  长度：{hypot(*vector):.4f}")

    # region prefix
    passages = [Passage(c.id, c.kb_id, vectors[c.id]) for c in load_chunks() if c.live]
    for title, group in (("加前缀", "questions"), ("不加前缀", "questions_plain")):
        queries = load_vectors(group)
        first = [top_k(queries[q.id], passages, 1, "travel")[0][0] for q in questions]
        right = sum(found in q.relevant for found, q in zip(first, questions, strict=True))
        print(f"查询{title}：{len(questions)} 道有答案的题，第一名答对 {right} 道")
    # endregion prefix


if __name__ == "__main__":
    main()
