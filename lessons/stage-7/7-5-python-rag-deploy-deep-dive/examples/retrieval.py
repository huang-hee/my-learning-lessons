"""用固定候选检验排序、权限和指标。分数与问题是课堂样本。"""

from collections import defaultdict

# region rank
scores = defaultdict(float)
for ranked in [["A", "C", "B"], ["B", "D", "E", "A"]]:
    for position, key in enumerate(ranked, start=1):
        scores[key] += 1 / (60 + position)
for key in ["A", "B"]:
    print(f"融合 {key}：{scores[key]:.6f}")

candidates = list(range(1, 11))
reranked = [1, 7, 2, 3, 4, 5, 6, 8, 9, 10]  # 固定重排结果
print("例外入选：", *(7 in items for items in [candidates[:5], reranked[:2], reranked[:1]]))
# endregion rank

# region evidence
ranked = [("finance", "expense-policy", 1), ("travel", "expense-policy", 2)]
print("先截断再授权：", [item for item in ranked[:1] if item[0] == "travel"])
print("先授权再截断：", [item for item in ranked if item[0] == "travel"][:1])

for name, before_context, cited in [
    ("旧版", [True, False, True], [True, False, True]),
    ("新版", [True, True, True], [True, False, True]),
]:
    found, total = sum(before_context), len(before_context)
    print(f"{name} 前 2 命中 {found}/{total}，引用正确 {sum(cited)}/{total}")
# endregion evidence
