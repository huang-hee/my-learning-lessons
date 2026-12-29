"""替身对各种 SQL 写法的结论：该满分的满分，该判不过的判不过，拿不准的说「不一定是错的」。

正确写法和错误实现的样例在 correct/、wrong/，由 pnpm check:lessons 判，只核对过没过。
这里直接在替身上跑四条 SQL 用例，不需要 pgvector。
不在判题范围内（判题只跑 tests/），改了 vector_db.py 之后单独运行：
uv run --locked pytest judge_checks
"""

import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

LESSON_DIR = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(LESSON_DIR / "tests"), str(LESSON_DIR / "solution")]

import test_vector_sql as judge  # noqa: E402
from pgvector_sql import PUBLISH_SQL, SEARCH_SQL  # noqa: E402

from vector_db import StandIn  # noqa: E402

CHECKS = [
    judge.test_search_order,
    judge.test_search_scope,
    judge.test_publish_switch,
    judge.test_publish_missing,
]
QUERY = "%(query)s::vector"
SIMILARITY = f"1 - (embedding <=> {QUERY}) AS similarity"
ORDER = f"ORDER BY embedding <=> {QUERY}, chunk_id"
VERSION = "(version = %(version)s)"
TRAVEL = "WHERE kb_id = %(kb_id)s AND live"


def search(old: str, new: str) -> tuple[str, str]:
    """参考答案的 SEARCH_SQL 换掉一处。"""
    assert old in SEARCH_SQL, f"参考答案里找不到 {old!r}，更新这里的写法"
    return SEARCH_SQL.replace(old, new), PUBLISH_SQL


def publish(old: str, new: str) -> tuple[str, str]:
    """参考答案的 PUBLISH_SQL 换掉一处。"""
    assert old in PUBLISH_SQL, f"参考答案里找不到 {old!r}，更新这里的写法"
    return SEARCH_SQL, PUBLISH_SQL.replace(old, new)


def named(source: str, name: str) -> tuple[str, str]:
    """查询向量在子查询里起名，后面两处用这个名字。"""
    return (
        f"{source} SELECT chunk_id, 1 - (embedding <=> {name}) AS similarity FROM chunks, q "
        f"{TRAVEL} ORDER BY embedding <=> {name}, chunk_id LIMIT %(k)s",
        PUBLISH_SQL,
    )


def outcomes(sqls: tuple[str, str]) -> list[str]:
    """四条用例的说明，满足的是空字符串。"""
    queries = SimpleNamespace(SEARCH_SQL=sqls[0], PUBLISH_SQL=sqls[1])
    notes = []
    stand_in = StandIn()
    try:
        for check in CHECKS:
            stand_in.execute("DELETE FROM chunks")
            try:
                check(stand_in, queries)  # type: ignore[arg-type]
                notes.append("")
            except (AssertionError, pytest.fail.Exception) as error:
                notes.append(str(error))
    finally:
        stand_in.close()
    return notes


# 在 pgvector 上满分，替身也要满分
RIGHT = {
    "WITH 里起名 vec": named(f"WITH q AS (SELECT {QUERY} AS vec)", "q.vec"),
    "WITH 里起名 vector": named(f"WITH q AS (SELECT {QUERY} AS vector)", "q.vector"),
    "WITH 里 CAST 再起名": named("WITH q AS (SELECT CAST(%(query)s AS vector) AS vec)", "q.vec"),
    "WITH 写列名": named(f"WITH q(vec) AS (VALUES ({QUERY}))", "q.vec"),
    "CAST 成 vector(512)": search(QUERY, "CAST(%(query)s AS vector(512))"),
    "CAST 里套括号": search(QUERY, "CAST(((%(query)s)) AS vector)"),
    "CAST 套 CAST": search(QUERY, "CAST(CAST(%(query)s AS vector) AS vector(512))"),
    "CAST 成 halfvec": search(
        SIMILARITY,
        "1 - (embedding::halfvec(512) <=> CAST(%(query)s AS halfvec(512))) AS similarity",
    ),
    "::double precision": search(
        SIMILARITY, f"(1 - (embedding <=> {QUERY}))::double precision AS similarity"
    ),
    "::numeric(12, 9)": search(
        SIMILARITY, f"(1 - (embedding <=> {QUERY}))::numeric(12, 9) AS similarity"
    ),
    "查询向量在左": search(SIMILARITY, f"1 - ({QUERY} <=> embedding::vector) AS similarity"),
    "取负再加 1": search(SIMILARITY, f"-(embedding <=> {QUERY}) + 1 AS similarity"),
    "live IS TRUE": search("AND live", "AND live IS TRUE"),
    "live = '1'": search("AND live", "AND live = '1'"),
    "live::int = 1": search("AND live", "AND live::int = 1"),
    "1 = 1 AND live": search("AND live", "AND 1 = 1 AND live"),
    "字符串里有 ==": search("AND live", "AND live AND chunk_id <> '=='"),
    "字符串里有 live = 1": search("AND live", "AND live AND content <> 'live = 1'"),
    "字符串里有 --": search("AND live", "AND content <> '--' AND live"),
    "字符串里有漏括号的距离": search("AND live", "AND content <> '1 - a <=> b' AND live"),
    "字符串里有转义的引号": search("AND live", "AND content <> 'it''s -- ==' AND live"),
    "字符串里有 ::": search("AND live", "AND content <> 'a::b' AND live"),
    "字符串是数字": search("AND live", "AND version <> '0' AND chunk_id <> '7' AND live"),
    "%% 还原成一个 %": search("AND live", "AND length('%%') = 1 AND live"),
    "'o' 不是真假值的缩写": search("AND live", "AND version <> 'o' AND live"),
    "双引号别名里有 ==": search("AS similarity", 'AS "a == b"'),
    "双引号别名里有 --": search("AS similarity", 'AS "a -- b"'),
    "双引号别名里有单引号": search("AS similarity", 'AS "it\'s ::"'),
    "注释里有不配对的引号": search("FROM chunks", "-- it's 注释，不写 ==\nFROM chunks"),
    "块注释里有 live = 1": search(
        "FROM chunks", "/* 不写 live = 1，\n 也不写 1 - a <=> b */ FROM chunks"
    ),
    "发布用 CASE": publish(VERSION, "CASE WHEN version = %(version)s THEN true ELSE false END"),
}

# 在 pgvector 上过不了，替身也要判不过，说明里要出现的文字
WRONG = {
    "漏括号": (search(SIMILARITY, f"1 - embedding <=> {QUERY} AS similarity"), "距离要加括号"),
    "漏括号，查询向量在左": (
        search(SIMILARITY, f"1 - {QUERY} <=> embedding AS similarity"),
        "距离要加括号",
    ),
    "漏括号，带类型转换": (
        search(SIMILARITY, f"1.0 - chunks.embedding::vector <=> {QUERY} AS similarity"),
        "距离要加括号",
    ),
    "漏括号，在 ORDER BY 里": (
        search(ORDER, f"ORDER BY 1 - embedding <=> {QUERY} DESC, chunk_id"),
        "距离要加括号",
    ),
    "live = 1": (search("AND live", "AND live = 1"), "live 是布尔值"),
    "0 <> live": (search("AND live", "AND 0 <> live"), "live 是布尔值"),
    "SET live = 1": (publish(VERSION, "1"), "live 是布尔值"),
    "查询用 ==": (search("kb_id = ", "kb_id == "), "没有 =="),
    "发布用 ==": (publish(VERSION, "(version == %(version)s)"), "没有 =="),
    "列名写错": (search("AND live", "AND lives"), "no such column: lives"),
    "不看 live": (search(" AND live", ""), "旧版更像也不能出现"),
    "距离从大到小": (search(ORDER, ORDER.replace(", chunk_id", " DESC, chunk_id")), "距离小的在前"),
}

# 替身认不出，不能断言是错的。说明里要出现停在哪里
UNKNOWN = {
    "live = 't'": (search("AND live", "AND live = 't'"), "live 只能和 true、false 比较"),
    "'true' = live": (search("AND live", "AND 'true' = live"), "live 只能和 true、false 比较"),
    "live IN ('yes')": (search("AND live", "AND live IN ('yes')"), "live 只能和 true、false 比较"),
    "live = 'tru'": (search("AND live", "AND live = 'tru'"), "SQL 里有 'tru'"),
    "NOT live = 'fals'": (search("AND live", "AND NOT live = 'fals'"), "SQL 里有 'fals'"),
    "live = ' YE '": (search("AND live", "AND live = ' YE '"), "SQL 里有 ' YE '"),
    "NOT live = 'of'": (search("AND live", "AND NOT live = 'of'"), "SQL 里有 'of'"),
    "live <> 'false'": (search("AND live", "AND live <> 'false'"), "live 只能和 true、false 比较"),
    "live = 'TRUE'::boolean": (
        search("AND live", "AND live = 'TRUE'::boolean"),
        "live 只能和 true、false 比较",
    ),
    "live::text = 'true'": (
        search("AND live", "AND live::text = 'true'"),
        "live 只能和 true、false 比较",
    ),
    "发布里的 'true'": (
        publish(VERSION, "(version = %(version)s AND 'true')"),
        "live 只能和 true、false 比较",
    ),
    "FETCH FIRST": (search("LIMIT %(k)s", "FETCH FIRST %(k)s ROWS ONLY"), "读到 FETCH 时认不出来"),
    "UPDATE 的别名不写 AS": (publish("UPDATE chunks", "UPDATE chunks c"), "读到 c 时认不出来"),
    "= ANY (SELECT …)": (
        search("kb_id = %(kb_id)s", "kb_id = ANY (SELECT %(kb_id)s)"),
        "读到 SELECT 时认不出来",
    ),
    "LATERAL": (
        (
            "SELECT chunk_id, 1 - d.distance AS similarity FROM chunks "
            f"CROSS JOIN LATERAL (SELECT embedding <=> {QUERY} AS distance) AS d "
            f"{TRAVEL} ORDER BY d.distance, chunk_id LIMIT %(k)s",
            PUBLISH_SQL,
        ),
        "时认不出来",
    ),
    "漏了逗号": (search("SELECT chunk_id,", "SELECT chunk_id"), "读到 1 时认不出来"),
    "关键字拼错": (search("SELECT", "SELCT"), "读到 SELCT 时认不出来"),
    "欧氏距离": (search("<=>", "<->"), "不会算 <->"),
    "负内积": (search("<=>", "<#>"), "不会算 <#>"),
}

# 课文写明替身会放过的写法，在 pgvector 上过不了
MISSED = {
    "ORDER BY similarity DESC": search(ORDER, "ORDER BY similarity DESC, chunk_id"),
    "ORDER BY 1 - similarity": search(ORDER, "ORDER BY 1 - similarity, chunk_id"),
    "ORDER BY -similarity": search(ORDER, "ORDER BY -similarity, chunk_id"),
    "WHERE 里用别名": search("AND live", "AND live AND similarity > -2"),
    "live IN (1)": search("AND live", "AND live IN (1)"),
    "相似度转成 ::int": search(SIMILARITY, f"(1 - (embedding <=> {QUERY}))::int AS similarity"),
}


@pytest.mark.parametrize("name", RIGHT | MISSED)
def test_full_marks(name: str) -> None:
    """正确的写法满分；课文写明替身会放过的，也确实放过。"""
    assert outcomes((RIGHT | MISSED)[name]) == [""] * len(CHECKS)


@pytest.mark.parametrize("name", WRONG)
def test_judged_wrong(name: str) -> None:
    """写错的判不过，说明里指出错在哪里，不说「不一定是错的」。"""
    sqls, text = WRONG[name]
    notes = "\n".join(outcomes(sqls))
    assert text in notes
    assert "不一定是错的" not in notes


@pytest.mark.parametrize("name", UNKNOWN)
def test_not_recognized(name: str) -> None:
    """替身认不出的，说明停在哪里，让读者先检查，再说不一定是错的。"""
    sqls, text = UNKNOWN[name]
    notes = "\n".join(outcomes(sqls))
    assert text in notes
    assert "先看这一处有没有写错" in notes and "不一定是错的" in notes
