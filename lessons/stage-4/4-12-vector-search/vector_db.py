"""运行练习里的 SQL：有 pgvector 用 pgvector，没有就用标准库 SQLite 加一个余弦距离函数。

演示和判题共用。找 pgvector 的顺序：环境变量 PGVECTOR_URL、本机装了 pgvector 扩展的 PostgreSQL。
"""

import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
from collections.abc import Iterable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from math import hypot
from pathlib import Path
from typing import TYPE_CHECKING, Any, Protocol

if TYPE_CHECKING:
    import psycopg

SCHEMA = (Path(__file__).resolve().parent / "schema.sql").read_text(encoding="utf-8")
INSERT = """
INSERT INTO chunks (chunk_id, kb_id, doc_id, version, live, content, embedding)
VALUES (%(chunk_id)s, %(kb_id)s, %(doc_id)s, %(version)s, %(live)s, %(content)s,
        %(embedding)s::vector)
"""

type Params = Mapping[str, object]
type Row = tuple[Any, ...]


class DatabaseUnavailable(Exception):
    """PGVECTOR_URL 指的数据库用不了，和练习代码没有关系。"""


class SqlMistake(ValueError):
    """在 PostgreSQL 里也会报错的写法。"""


class UnknownToStandIn(Exception):
    """替身不认识的写法，在 PostgreSQL 里不一定是错的。第一个参数写停在哪里。"""

    def __str__(self) -> str:
        return (
            f"{self.args[0]}。先看这一处有没有写错，比如漏了逗号、拼错关键字；"
            "确认没写错，就是替身不认识这种写法，不一定是错的："
            "按课文「运行索引实验」启动 pgvector、设好 PGVECTOR_URL 再运行"
        )


def failure(error: Exception) -> str:
    """一句话说清 SQL 为什么没跑起来。数据库自己报的错带上类型名。"""
    first = (str(error).splitlines() or [""])[0]
    ours = isinstance(error, SqlMistake | UnknownToStandIn)
    return first if ours else f"{type(error).__name__}：{first}"


class Database(Protocol):
    name: str
    is_pgvector: bool

    def execute(self, sql: str, params: Params | None = None) -> list[Row]: ...


def vector_text(vector: Iterable[float]) -> str:
    """pgvector 的文本写法：[0.1,0.2]。"""
    return "[" + ",".join(map(repr, vector)) + "]"


def insert_chunks(database: Database, rows: Iterable[Params]) -> None:
    for row in rows:
        database.execute(INSERT, row)


# region distance
def _cosine_distance(left: str, right: str) -> float:
    a, b = json.loads(left), json.loads(right)
    if len(a) != len(b):
        raise ValueError(f"different vector dimensions {len(a)} and {len(b)}")
    dot = sum(x * y for x, y in zip(a, b, strict=True))
    return 1 - float(dot) / (hypot(*a) * hypot(*b))


# endregion distance


# region translate
TYPE = r"(double\s+precision|character\s+varying|\w+)(\s*\([\d\s,]+\))?"
AS_VECTOR = r"\bAS\s+(vector|halfvec)\b(\s*\(\s*\d+\s*\))?(?=\s*\))"


def to_sqlite(sql: str) -> str:
    """把 pgvector 的写法换成 SQLite 认得的写法，语句的结构不动。"""
    sql, strings = set_strings_aside(sql)
    check_known(sql, strings)
    check_comparison(sql)
    sql = re.sub(r"::\s*" + TYPE, "", sql, flags=re.I)
    sql = re.sub(r"%\((\w+)\)s", r":\1", sql)
    sql = re.sub(AS_VECTOR, cast_to_text, sql, flags=re.I)
    check_precedence(sql)
    # -> 是 SQLite 自带的运算符，下面把它的实现换成余弦距离
    sql = sql.replace("<=>", "->")
    return re.sub(r"'(\d+)'", lambda found: strings[int(found[1])], sql).replace("%%", "%")


# endregion translate


def set_strings_aside(sql: str) -> tuple[str, list[str]]:
    """去掉注释，引号连同里面的内容换成 '0'、'1' 这样的编号，后面的检查和替换看不到它们。"""
    strings: list[str] = []

    def replace(found: re.Match[str]) -> str:
        if found[0][0] not in "'\"":
            return " "
        strings.append(found[0])
        return f"'{len(strings) - 1}'"

    pattern = r"""'(?:[^']|'')*'|"(?:[^"]|"")*"|--[^\n]*|/\*.*?\*/"""
    return re.sub(pattern, replace, sql, flags=re.S), strings


def cast_to_text(found: re.Match[str]) -> str:
    """CAST(… AS vector) 换成转成文本；子查询里给列起名 AS vector 不动。"""
    before = found.string[: found.start()]
    depth = 0
    for place in range(len(before) - 1, -1, -1):
        if before[place] == ")":
            depth += 1
        elif before[place] == "(":
            if depth == 0:
                cast = re.search(r"\bCAST\s*$", before[:place], re.I)
                return "AS text" if cast else found[0]
            depth -= 1
    return found[0]


# true、false、yes、no、on、off 都可以只写开头几个字母，'o' 分不清是 on 还是 off，PostgreSQL 会报错
BOOLEAN_TEXT = re.compile(r"'\s*(t(r(ue?)?)?|f(a(l(se?)?)?)?|y(es?)?|no?|on|off?)\s*'", re.I)


def check_known(sql: str, strings: list[str]) -> None:
    """PostgreSQL 能运行、替身会悄悄算错或者说不清楚的写法。"""
    if text := next(filter(BOOLEAN_TEXT.fullmatch, strings), None):
        # SQLite 用 1 和 0 存布尔值，和 'true' 比永远不相等，不报错，只是查不到
        raise UnknownToStandIn(
            f"SQL 里有 {text}，替身里 live 只能和 true、false 比较，不能和这样的字符串比"
        )
    if other := re.search(r"<->|<#>|<\+>", sql):
        raise UnknownToStandIn(f"替身只会算余弦距离 <=>，不会算 {other[0]}")


LIVE_AS_NUMBER = re.compile(
    r"\blive\s*(=|<>|!=)\s*[01]\b(?!\s*::)|(?<![\w.])[01]\s*(=|<>|!=)\s*(\w+\.)?live\b(?!\s*::)",
    re.I,
)


def check_comparison(sql: str) -> None:
    """SQLite 里能用、PostgreSQL 会报错的比较。"""
    if "==" in sql:
        raise SqlMistake("PostgreSQL 判断相等只用一个等号，没有 ==")
    if LIVE_AS_NUMBER.search(sql):
        raise SqlMistake("live 是布尔值，PostgreSQL 里不能写成 0 或 1，也不能和它们比较")


def check_precedence(sql: str) -> None:
    """SQLite 先算 <=>，PostgreSQL 先算加减乘除：1 - a <=> b 会变成 (1 - a) <=> b。"""
    mirror = str.maketrans("()", ")(")
    for found in re.finditer("<=>", sql):
        before = _after_operand(sql[: found.start()][::-1].translate(mirror))
        after = _after_operand(sql[found.end() :])
        if before.startswith(("+", "-", "*", "/")) or after.startswith(("+", "-", "*", "/")):
            raise SqlMistake("PostgreSQL 先算加减乘除，再算 <=>，距离要加括号：1 - (a <=> b)")


def _after_operand(text: str) -> str:
    """去掉开头的一个值：名字、参数、字符串、一对括号，或者函数调用。"""
    value = r"\s*('[^']*'|[\w.:]+)?\s*"
    text = re.sub(value, "", text, count=1)
    if not text.startswith("("):
        return text
    depth = 0
    for place, char in enumerate(text):
        depth += (char == "(") - (char == ")")
        if depth == 0:
            return re.sub(value, "", text[place + 1 :], count=1)
    return ""


class StandIn:
    name = "SQLite 替身"
    is_pgvector = False

    def __init__(self) -> None:
        self._db = sqlite3.connect(":memory:", isolation_level=None, check_same_thread=False)
        self._db.create_function("->", 2, _cosine_distance, deterministic=True)
        self._db.create_collation("C", lambda a, b: (a > b) - (a < b))
        self._db.execute(SCHEMA)

    def execute(self, sql: str, params: Params | None = None) -> list[Row]:
        translated = to_sqlite(sql)
        try:
            return self._db.execute(translated, dict(params or {})).fetchall()
        except sqlite3.OperationalError as error:
            if "user-defined function" in str(error):
                raise SqlMistake("<=> 的两边要是维度相同的向量") from error
            if str(error).startswith(("no such column", "no such table", "ambiguous column")):
                raise
            near = re.match('near "(.+)": syntax error', str(error))
            place = f"读到 {near[1]} 时认不出来" if near else f"SQLite 报告 {error}"
            raise UnknownToStandIn(place) from error

    def close(self) -> None:
        self._db.close()


def _unavailable(problem: str, error: Exception) -> str:
    reason = " ".join(str(error).split())[:200]
    return (
        f"环境变量 PGVECTOR_URL 指的数据库{problem}，不是练习代码的问题。"
        "容器刚启动就等几秒再试，已经停掉就重新启动，见 4.12「运行索引实验」；"
        "不想用它判题和演示，就取消这个变量：unset PGVECTOR_URL"
        f"（PowerShell 用 Remove-Item Env:PGVECTOR_URL）。原因：{reason}"
    )


def connect(url: str) -> "psycopg.Connection[Row]":
    """连上数据库并打开 vector 扩展，做不到时抛出 DatabaseUnavailable。"""
    import psycopg

    try:
        db = psycopg.connect(url, autocommit=True, connect_timeout=5)
    except psycopg.Error as error:
        raise DatabaseUnavailable(_unavailable("连不上", error)) from error
    try:
        db.execute("CREATE EXTENSION IF NOT EXISTS vector")
    except psycopg.Error as error:
        db.close()
        raise DatabaseUnavailable(_unavailable("没有可用的 pgvector 扩展", error)) from error
    return db


def connect_or_exit() -> "psycopg.Connection[Row]":
    """只能在 pgvector 上跑的示例用：没设地址或者连不上，说一句就退出。"""
    url = os.environ.get("PGVECTOR_URL")
    if not url:
        sys.exit("先启动 pgvector，再把地址写进环境变量 PGVECTOR_URL，见 4.12「运行索引实验」")
    try:
        return connect(url)
    except DatabaseUnavailable as error:
        sys.exit(str(error))


class PgVector:
    name = "pgvector"
    is_pgvector = True

    def __init__(self, url: str) -> None:
        self._db = connect(url)
        self._db.execute(SCHEMA.encode())
        # 停不下来的 SQL 由数据库自己取消，否则判题结束了它还在运行
        self._db.execute("SET statement_timeout = '3s'")

    def execute(self, sql: str, params: Params | None = None) -> list[Row]:
        cursor = self._db.execute(sql.encode(), dict(params) if params else None)
        return cursor.fetchall() if cursor.description else []

    def close(self) -> None:
        self._db.close()


def _local_extension() -> bool:
    """本机的 PostgreSQL 装了 pgvector 扩展没有。"""
    pg_config = shutil.which("pg_config")
    if pg_config is None:
        return False
    done = subprocess.run([pg_config, "--sharedir"], capture_output=True, text=True, timeout=10)
    return (Path(done.stdout.strip()) / "extension" / "vector.control").exists()


@contextmanager
def open_database() -> Iterator[Database]:
    """打开一个空的 chunks 表，用完就丢。"""
    url = os.environ.get("PGVECTOR_URL")
    if url:
        real = PgVector(url)
        try:
            yield real
        finally:
            real.close()
    elif _local_extension():
        from lesson_kit import start_postgres

        with start_postgres(sources=["local"]) as service:
            local: PgVector | StandIn
            try:
                local = PgVector(service.url)
            except DatabaseUnavailable:
                # pg_config 查到了扩展，启动起来的却是另一份 PostgreSQL
                local = StandIn()
            try:
                yield local
            finally:
                local.close()
    else:
        stand_in = StandIn()
        try:
            yield stand_in
        finally:
            stand_in.close()


def as_rows(chunks: Sequence[Any], vectors: Mapping[str, Sequence[float]]) -> list[Params]:
    """把 kb.py 的片段和向量配成要写入的行。"""
    return [
        {
            "chunk_id": chunk.id,
            "kb_id": chunk.kb_id,
            "doc_id": chunk.doc_id,
            "version": chunk.version,
            "live": chunk.live,
            "content": chunk.text,
            "embedding": vector_text(vectors[chunk.id]),
        }
        for chunk in chunks
    ]
