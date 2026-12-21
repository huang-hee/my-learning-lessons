from grounded_fixture import QUESTION, TRAVEL, document, travel_policy
from grounded_search import (
    answer_question,
    lexical_terms,
    make_citation,
    rank_candidates,
    rank_channel,
    resolve_citation,
    select_candidates,
)

sources = [
    travel_policy(1, 650),
    travel_policy(2, 700),
    travel_policy(2, 920, scope=("other", "travel")),
    document("guide", 1, "预订指南", "上海住店一晚最多可保留一张预订单。"),
    document("car", 1, "租车说明", "深圳租车每天须登记里程。"),
    document("receipt", 1, "预订单编号", "上海预订平台记录 TR-42 REF-71。"),
]
active = {(source.scope, source.source_id): source.version for source in sources}
active[(TRAVEL, "travel-policy")] = 1

print("第 1 幕　两路融合改变候选顺序")
question = "住宿 TR-42 REF-71"
candidates = select_candidates(TRAVEL, sources, active)
terms = lexical_terms(question)
lexical = rank_channel(candidates, lambda text: len(terms & lexical_terms(text)))
ranked = rank_candidates(question, candidates)
print(f"词项榜首：{lexical[0].source.title if lexical else '无'}")
print(f"融合顺序：{'、'.join(item.source.title for item in ranked) or '无'}")

print("第 2 幕　按引用回读当时的原文")
first = answer_question("上海住店一晚最多多少？", TRAVEL, sources, active)
print(first["answer"] or first["reason"])
citation = (
    first["citations"][0] if first["citations"] else (make_citation(ranked[0]) if ranked else None)
)
print(f"引用：{citation}")
active[(TRAVEL, "travel-policy")] = 2
second = answer_question(QUESTION, TRAVEL, sources, active)
print(f"切到 v2：{second['answer'] or second['reason']}")
if citation:
    print(f"旧引用仍指向：{resolve_citation(TRAVEL, sources, citation)}")
active[(TRAVEL, "travel-policy")] = 1
rolled_back = answer_question(QUESTION, TRAVEL, sources, active)
print(f"回滚到 v1：{rolled_back['answer'] or rolled_back['reason']}")

print("第 3 幕　有相关段落，仍然可能拒答")
missing = "深圳租车每天限额是多少？"
visible = rank_candidates(missing, select_candidates(TRAVEL, sources, active))
print(f"候选榜首：{visible[0].source.title if visible else '无'}")
print(answer_question(missing, TRAVEL, sources, active))
