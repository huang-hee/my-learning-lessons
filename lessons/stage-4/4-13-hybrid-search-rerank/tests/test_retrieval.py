from collections.abc import Callable
from types import ModuleType

from lesson_kit import assert_equal, assert_raises, call_within

type PolicyTypes = tuple[Callable[..., object], Callable[..., object]]


def test_keywords(retrieval: ModuleType, policy_types: PolicyTypes) -> None:
    """关键词候选按不重复的命中词数排序，排除零命中的片段"""
    chunk, query = policy_types
    chunks = [
        chunk("z", "编号与表格", ("F-24", "表格"), (0, 1, 0)),
        chunk("d", "仅编号", ("f-24", "f-24"), (1, 0, 0)),
        chunk("a", "仅表格", ("表格",), (0, 0, 1)),
        chunk("x", "随手记", ("笔记",), (1, 0, 0)),
    ]
    question = query("f-24 表格", ("f-24", "f-24", "表格"), (1, 0, 0))
    actual = call_within(lambda: retrieval.keyword_search(question, chunks, 10), seconds=1)
    assert_equal(
        "命中词数相同按片段 ID 升序，编号大小写视为相同", expected=["z", "a", "d"], actual=actual
    )
    assert_equal(
        "limit=1 时只保留第一个",
        expected=["z"],
        actual=retrieval.keyword_search(question, chunks, 1),
    )


def test_vectors(retrieval: ModuleType, policy_types: PolicyTypes) -> None:
    """向量候选按余弦相似度排序，只取指定条数"""
    chunk, query = policy_types
    chunks = [
        chunk("z", "方向相同", (), (6, 8, 0)),
        chunk("a", "方向也相同", (), (3, 4, 0)),
        chunk("long", "长度大但方向不同", (), (300, 0, 0)),
        chunk("zero", "零向量", (), (0, 0, 0)),
        chunk("opposite", "方向相反", (), (-3, -4, 0)),
    ]
    question = query("示例", (), (3, 4, 0))
    actual = call_within(lambda: retrieval.vector_search(question, chunks, 4), seconds=1)
    assert_equal(
        "余弦相同按片段 ID 升序，零向量按零相似度处理",
        expected=["a", "z", "long", "zero"],
        actual=actual,
    )
    assert_equal(
        "相似度为负的片段也参与排序，窗口够大时应出现在榜尾",
        expected=["a", "z", "long", "zero", "opposite"],
        actual=retrieval.vector_search(question, chunks, 5),
    )
    assert_equal(
        "limit=0 时返回空列表", expected=[], actual=retrieval.vector_search(question, chunks, 0)
    )


def test_fuse_overlap(retrieval: ModuleType) -> None:
    """融合时同一片段只输出一次，并累加它在不同榜单的贡献"""
    actual = call_within(lambda: retrieval.fuse([["b", "a"], ["c", "a"]]), seconds=1)
    assert_equal(
        "两路都出现的 a 有两份贡献，其余同分按片段 ID 升序", expected=["a", "b", "c"], actual=actual
    )


def test_fuse_positions(retrieval: ModuleType) -> None:
    """融合按从 1 开始的名次计算分数，并使用给定的平滑常数"""
    rankings = [["a", "c", "b"], ["d", "b"]]
    # b 为 1/3 + 1/2，a 和 d 各得 1。若常数无效，b 会排到最前。
    assert_equal(
        "常数为 0 时，第 1 名贡献为 1",
        expected=["a", "d", "b", "c"],
        actual=retrieval.fuse(rankings, 0),
    )
    assert_equal(
        "常数变大，两路都出现的 b 排到最前",
        expected=["b", "a", "d", "c"],
        actual=retrieval.fuse(rankings),
    )
    # b 在两路都是第 62 名。常数为 60 时，2/122 刚好等于两个首位各自的 1/61。
    default_rankings = [
        [first, *(f"{first}-{rank}" for rank in range(2, 62)), "b"] for first in ("a", "c")
    ]
    assert_equal(
        "省略常数时按 60 计分，三个候选同分后按 ID 排序",
        expected=["a", "b", "c"],
        actual=retrieval.fuse(default_rankings)[:3],
    )


def test_fuse_duplicate(retrieval: ModuleType) -> None:
    """单个榜单有重复片段时，先按首次出现去重再计算名次"""
    rankings = [["c", "c", "b"], [], ["a", "d", "b"]]
    # 去重后 b 为第 2 和第 3 名。常数为 0 时仍低于两个第 1 名。
    assert_equal(
        "同一路 c 只得一次第 1 名的分数",
        expected=["a", "c", "b", "d"],
        actual=retrieval.fuse(rankings, 0),
    )
    rank_sensitive = [["x", "x", "a"], ["x", "b", "c"]]
    assert_equal(
        "重复的 x 不占下一名的位置",
        expected=["x", "a", "b", "c"],
        actual=retrieval.fuse(rank_sensitive),
    )
    assert_equal("空榜单没有贡献", expected=[], actual=retrieval.fuse([[], []]))


def test_rerank_phrases(retrieval: ModuleType, policy_types: PolicyTypes) -> None:
    """重排按查询与候选正文共同出现的指定短语数降序排列"""
    chunk, query = policy_types
    candidates = [
        chunk("wide", "住宿报销期限", ("行程单", "发票"), (0, 1, 0)),
        chunk("rail", "高铁须有发票，发票仅收电子发票", (), (1, 0, 0)),
        chunk("taxi", "网约车有发票和行程单，两处行程单指同一材料", (), (0, 0, 1)),
    ]
    question = query("行程单与发票都要吗？", (), (0, 1, 0))
    actual = call_within(lambda: retrieval.rerank(question, candidates), seconds=1)
    assert_equal(
        "只对查询和候选正文都命中的短语计分", expected=["taxi", "rail", "wide"], actual=actual
    )
    for phrase, candidates, expected in [
        (
            "发票",
            [
                chunk("itinerary", "须交行程单", (), (0, 0, 1)),
                chunk("invoice", "须交发票", (), (0, 0, 1)),
            ],
            ["invoice", "itinerary"],
        ),
        (
            "入住明细",
            [
                chunk("plain", "须交申请", (), (0, 0, 1)),
                chunk("stay", "须交入住明细", (), (0, 0, 1)),
            ],
            ["stay", "plain"],
        ),
    ]:
        question = query(f"需要提交{phrase}吗？", (), (0, 1, 0))
        assert_equal(
            f"查询只问「{phrase}」时，正文命中这一短语的片段排在前面",
            expected=expected,
            actual=retrieval.rerank(question, candidates),
        )


def test_rerank_boundary(retrieval: ModuleType, policy_types: PolicyTypes) -> None:
    """只重排传入的候选，短语得分相同就保留原顺序"""
    chunk, query = policy_types
    candidates = [
        chunk("z-other", "电子发票", (), (0, 0, 1)),
        chunk("a-other", "电子发票", (), (0, 0, 1)),
    ]
    question = query("发票加行程单", (), (0, 1, 0))
    assert_equal(
        "未传入的网约车条款无法补入，同分按融合顺序",
        expected=["z-other", "a-other"],
        actual=retrieval.rerank(question, candidates),
    )
    assert_equal("没有候选时仍为空", expected=[], actual=retrieval.rerank(question, []))


def test_recall(retrieval: ModuleType) -> None:
    """Recall@k 用前 k 条命中的不同标注片段数除以全部标注片段数"""
    ranking = ["c", "c", "x", "a", "b"]
    relevant = {"c", "b"}
    assert_equal(
        "重复命中只算一次，位置在前 k 条以外的片段不计入",
        expected=0.5,
        actual=retrieval.recall_at(ranking, relevant, 4),
    )
    assert_equal(
        "两条标注都进入窗口才得 1", expected=1.0, actual=retrieval.recall_at(ranking, relevant, 5)
    )
    assert_equal(
        "没有返回内容时没命中任何片段", expected=0.0, actual=retrieval.recall_at([], relevant, 2)
    )
    assert_equal(
        "k 为 0 时没有条目进入计分窗口",
        expected=0.0,
        actual=retrieval.recall_at(["x"], {"x"}, 0),
    )
    assert_raises(
        ValueError, lambda: retrieval.recall_at(ranking, set(), 2), note="无标注题不能计算召回率"
    )
