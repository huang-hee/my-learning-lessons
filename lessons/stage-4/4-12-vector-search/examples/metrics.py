"""三种度量的排名什么时候相同，什么时候不同。"""

from math import dist, hypot

import use_lesson  # noqa: F401

from kb import load_chunks, load_vectors

QUERY = (1.0, 0.0)
SAMPLES = {"短，同向": (0.5, 0.0), "长，偏一点": (4.0, 3.0), "差不多长，偏很多": (0.6, 0.8)}


# region metrics
def cosine(a: tuple[float, ...], b: tuple[float, ...]) -> float:
    return inner(a, b) / (hypot(*a) * hypot(*b))


def inner(a: tuple[float, ...], b: tuple[float, ...]) -> float:
    return sum(x * y for x, y in zip(a, b, strict=True))


# endregion metrics


def main() -> None:
    print("第 1 幕 · 长度不同的向量，三种度量各选各的")
    for name, vector in SAMPLES.items():
        print(
            f"  {name}：余弦 {cosine(QUERY, vector):.2f}　"
            f"内积 {inner(QUERY, vector):.2f}　欧氏距离 {dist(QUERY, vector):.2f}"
        )
    print("  余弦最像：" + max(SAMPLES, key=lambda name: cosine(QUERY, SAMPLES[name])))
    print("  内积最大：" + max(SAMPLES, key=lambda name: inner(QUERY, SAMPLES[name])))
    print("  距离最近：" + min(SAMPLES, key=lambda name: dist(QUERY, SAMPLES[name])))

    # region normalized
    print("第 2 幕 · 语料里的真实向量，长度都是 1")
    chunks = load_vectors("chunks")
    lengths = [hypot(*vector) for vector in chunks.values()]
    print(f"  最短 {min(lengths):.6f}，最长 {max(lengths):.6f}")
    keys = [chunk.id for chunk in load_chunks()]
    same = 0
    for query in load_vectors("questions").values():
        by_cosine = sorted(keys, key=lambda key: -cosine(query, chunks[key]))
        by_inner = sorted(keys, key=lambda key: -inner(query, chunks[key]))
        by_distance = sorted(keys, key=lambda key: dist(query, chunks[key]))
        same += by_cosine == by_inner == by_distance
    print(f"  {len(load_vectors('questions'))} 个问题里，三种排名完全相同的有 {same} 个")
    # endregion normalized


if __name__ == "__main__":
    main()
