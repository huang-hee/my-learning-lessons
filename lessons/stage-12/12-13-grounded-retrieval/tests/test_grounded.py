from types import ModuleType

from lesson_kit import assert_equal


def test_scope(search: ModuleType, samples: ModuleType) -> None:
    """候选只包含指定工作空间和知识库的分段"""
    scope = samples.TRAVEL
    other_space = "other", "travel"
    other_library = "ops", "finance"
    sources = [
        samples.travel_policy(1, 650),
        samples.travel_policy(1, 999, scope=other_space),
        samples.travel_policy(1, 888, scope=other_library),
    ]
    active = {(source.scope, source.source_id): 1 for source in sources}
    candidates = search.select_candidates(scope, sources, active)
    assert_equal(
        "同一 sourceId 在不同工作空间或知识库出现时，只能选中当前范围",
        expected=[scope, scope],
        actual=[candidate.source.scope for candidate in candidates],
    )


def test_active(search: ModuleType, samples: ModuleType) -> None:
    """切换活动版本后只检索该版本的分段"""
    scope = samples.TRAVEL
    sources = [
        samples.travel_policy(1, 650),
        samples.travel_policy(2, 700),
        samples.document("draft", 1, "未发布", "上海住宿每晚上限 999 元。"),
    ]
    for version in (2, 1):
        active = {(scope, "travel-policy"): version}
        candidates = search.select_candidates(scope, sources, active)
        assert_equal(
            f"将活动版本设为 {version} 后，候选不应包括另一版本或未发布文档",
            expected=[("travel-policy", version)] * 2,
            actual=[(c.source.source_id, c.source.version) for c in candidates],
        )


def test_lexical(search: ModuleType, samples: ModuleType) -> None:
    """只靠编号匹配的分段也能进入检索结果"""
    sources = [
        samples.document("first", 1, "流程图", "费用流程对照编号 TR-270。"),
        samples.document("second", 1, "其他编号", "费用流程对照编号 TR-2702。"),
    ]
    candidates = [search.Candidate(source, source.chunks[0]) for source in sources]
    ranked = search.rank_candidates("tr-270", candidates)
    assert_equal(
        "需要按完整编号命中 TR-270，避免把编号当成前缀",
        expected=["first"],
        actual=[candidate.source.source_id for candidate in ranked],
    )


def test_fusion(search: ModuleType, samples: ModuleType) -> None:
    """融合词项与语义排序且结果不受分段输入顺序影响"""
    sources = [
        samples.document("a", 1, "编号资料", "AA-1 AA-2 AA-3 AA-4 AA-5"),
        samples.document("b", 1, "制度", "下榻标准 AA-1"),
        samples.document("c", 1, "概念命中", "宾馆须提前预约"),
        samples.document("d", 1, "概念命中", "宾馆须登记"),
    ]
    for ordering in (sources, list(reversed(sources))):
        candidates = [search.Candidate(source, source.chunks[0]) for source in ordering]
        ranked = search.rank_candidates("住宿 AA-1 AA-2 AA-3 AA-4 AA-5", candidates)
        assert_equal(
            "只有一榜命中的资料也保留，两榜命中的制度排在最前，同分用稳定键排序",
            expected=["b", "a", "c", "d"],
            actual=[candidate.source.source_id for candidate in ranked],
        )


def test_build_citation(search: ModuleType, samples: ModuleType) -> None:
    """引用记录对应原文版本和七个定位字段"""
    source = samples.travel_policy(1, 650)
    citation = search.make_citation(search.Candidate(source, source.chunks[1]))
    assert_equal(
        "引用应按原文索引保存，开头的 emoji 在 Python 中占一个位置",
        expected={
            "sourceId": "travel-policy",
            "version": 1,
            "chunkId": "chunk-2",
            "start": 10,
            "end": 43,
            "quote": "第 4.2 条 上海住宿每晚上限 650 元。超出部分须补充说明。",
            "title": "差旅管理办法",
        },
        actual=citation,
    )


def test_read_citation(search: ModuleType, samples: ModuleType) -> None:
    """回读只接受当前范围内指定版本的有效引用"""
    source = samples.travel_policy(1, 651)
    new = samples.travel_policy(2, 781)
    tenant = ("other", "travel")
    same_id = samples.travel_policy(1, 659, scope=tenant)
    chunk = source.chunks[1]
    quote = source.text[chunk.start : chunk.end]
    citation = {
        "sourceId": source.source_id,
        "version": source.version,
        "chunkId": chunk.chunk_id,
        "start": chunk.start,
        "end": chunk.end,
        "quote": quote,
        "title": source.title,
    }
    sources = [new, same_id, source]
    assert_equal(
        "即使新版在前面，引用仍需回读它原来的版本",
        expected=quote,
        actual=search.resolve_citation(samples.TRAVEL, sources, citation),
    )
    assert_equal(
        "另一个工作空间的同名编号不能用来还原这条引用",
        expected=None,
        actual=search.resolve_citation(tenant, sources, citation),
    )
    for change in (
        {"sourceId": "unknown"},
        {"chunkId": "chunk-x"},
        {"version": 2},
        {"version": True},
        {"start": 11},
        {"end": 1000},
        {"end": -1},
        {"quote": "伪造的金额"},
        {"title": "改变标题"},
    ):
        assert_equal(
            f"定位字段或原文被修改时，不返回任何摘录：{change}",
            expected=None,
            actual=search.resolve_citation(samples.TRAVEL, sources, citation | change),
        )
    for missing in citation:
        incomplete = {key: value for key, value in citation.items() if key != missing}
        assert_equal(
            f"引用缺少 {missing}，应直接返回空结果",
            expected=None,
            actual=search.resolve_citation(samples.TRAVEL, sources, incomplete),
        )


def test_answer(search: ModuleType, samples: ModuleType) -> None:
    """从排名最高的有效证据取金额和引用"""
    valid = samples.document("regulation", 2, "外勤规定", "第 3 条 杭州住宿每晚上限 581 元。")
    sources = [
        valid,
        samples.document("aa", 1, "预订指南", "杭州住店一晚最多可保留一张预订单。"),
        samples.document("bb", 1, "北京标准", "北京住宿每晚上限 723 元。"),
        samples.document("cc", 1, "按日标准", "杭州住宿每天上限 902 元。"),
    ]
    scope = samples.TRAVEL
    active = {(scope, source.source_id): source.version for source in sources}
    actual = search.answer_question("杭州住店一晚最多多少？", scope, sources, active)
    assert_equal(
        "城市、事项、计费周期相同的制度条款才是证据，金额从该条抽取",
        expected={
            "status": "answered",
            "answer": "杭州住宿每晚上限 581 元。",
            "reason": None,
            "citations": [
                {
                    "sourceId": "regulation",
                    "version": 2,
                    "chunkId": "chunk-1",
                    "start": 0,
                    "end": len(valid.text),
                    "quote": valid.text,
                    "title": "外勤规定",
                }
            ],
        },
        actual=actual,
    )

    sources = [
        samples.document("a-policy", 1, "简版规定", "杭州住宿每晚限额 581 元。"),
        samples.document("0-guide", 1, "预订指南", "杭州住宿每晚线上预订到午夜。"),
        samples.document("z-policy", 1, "正式规定", "杭州住宿每晚上限 581 元。"),
    ]
    active = {(scope, source.source_id): source.version for source in sources}
    actual = search.answer_question("杭州住宿每晚上限是多少？", scope, sources, active)
    assert_equal(
        "两条合格证据金额相同，应回答并只引用融合排序较高的正式规定",
        expected=("answered", "杭州住宿每晚上限 581 元。", ["z-policy"]),
        actual=(
            actual["status"],
            actual["answer"],
            [ref["sourceId"] for ref in actual["citations"]],
        ),
    )


def test_refuse(search: ModuleType, samples: ModuleType) -> None:
    """证据缺失、条件不明或金额冲突时拒答且不附引用"""
    scope = samples.TRAVEL
    sources = [
        samples.travel_policy(1, 650),
        samples.document("a", 1, "租车说明", "深圳租车每天须登记里程。"),
        samples.document("b", 1, "补充规定", "上海住宿每晚上限 733 元。"),
        samples.document("c", 1, "未生效规则", "深圳租车每天限额 222 元。下月起执行。"),
        samples.document("d", 1, "租车交通费", "深圳租车每天交通费 520 元。"),
    ]
    active = {(scope, source.source_id): 1 for source in sources}
    for question, reason in (
        ("深圳租车每天限额是多少？", "no_evidence"),
        ("上海住宿每晚超额多少？", "no_evidence"),
        ("上海住宿每晚上限是多少？", "ambiguous"),
    ):
        assert_equal(
            f"问题 {question} 无唯一可用证据时，返回明确的拒答原因",
            expected={"status": "refused", "answer": None, "reason": reason, "citations": []},
            actual=search.answer_question(question, scope, sources, active),
        )
