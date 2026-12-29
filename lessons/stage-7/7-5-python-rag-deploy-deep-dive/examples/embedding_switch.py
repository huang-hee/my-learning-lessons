"""换了嵌入模型，新旧向量混在一个索引里会怎样。向量是手写的教学数据。"""

import math

# region vectors
# 两个模型都是三维，但每一维的意思不一样。每个模型自己和自己比，都是对的
OLD = {"住宿标准": (0.9, 0.1, 0.1), "餐费标准": (0.1, 0.9, 0.1), "请假流程": (0.1, 0.1, 0.9)}
NEW = {"住宿标准": (0.1, 0.9, 0.2), "餐费标准": (0.2, 0.1, 0.9), "请假流程": (0.9, 0.2, 0.1)}
QUESTION_NEW = (0.1, 0.8, 0.3)  # 「出差住哪种酒店」，用新模型算的


def cosine(a: tuple[float, ...], b: tuple[float, ...]) -> float:
    return math.sumprod(a, b) / (math.hypot(*a) * math.hypot(*b))


def search(index: dict[str, tuple[float, ...]]) -> str:
    return max(index, key=lambda title: cosine(index[title], QUESTION_NEW))


# endregion vectors

print("全是旧向量，用新模型的问题去查：", search(OLD))
print("重建了一半：", search(OLD | {"请假流程": NEW["请假流程"]}))
print("全部重建完：", search(NEW))
