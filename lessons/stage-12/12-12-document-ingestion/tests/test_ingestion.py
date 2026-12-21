import sqlite3
from contextlib import closing
from functools import partial
from pathlib import Path
from types import ModuleType
from typing import Any

from lesson_kit import assert_equal, assert_raises, call_within

SOURCE_ID = "policy"
TITLE = "住宿标准"
OLD = "🧳  差旅\r\n\r\n  上海住宿上限 680 元。  \r\n"
NEW = "新版\n\n上海住宿上限 740 元。"


def test_upload(knowledge_store: ModuleType, tmp_path: Path) -> None:
    """上传只接受非空且未超限的 UTF-8 文本，并保留原文"""
    store = knowledge_store.Store(tmp_path / "library.db")
    for body in [b"", b" \r\n", b"\xff", ("中" * 10667).encode()]:
        assert_raises(
            ValueError,
            partial(store.upload, SOURCE_ID, TITLE, body),
            note="拒绝空正文、无效编码和超过 32000 字节的字节串",
        )
    exact_limit = ("中" * 10666 + "\r\n").encode()
    v1 = store.upload(SOURCE_ID, TITLE, exact_limit)
    v2 = store.upload(SOURCE_ID, TITLE, OLD.encode())
    assert_equal("每篇文档从 1 开始分配版本号", expected=(1, 2), actual=(v1, v2))
    assert_equal(
        "应接受恰好 32000 字节 的正文",
        expected=exact_limit.decode(),
        actual=store.original(SOURCE_ID, v1),
    )
    assert_equal(
        "上传后回读包括空格、换行和表情符号的原文",
        expected=OLD,
        actual=store.original(SOURCE_ID, v2),
    )


def test_offsets(documents: ModuleType) -> None:
    """段落的位置按原文的 Python 字符区间记录"""
    text = "\r\n  🧳 上海\r\n次行  \r\n   \r\n  上海  "
    chunks = documents.split_text(text)
    first, second = "🧳 上海\r\n次行", "上海"
    start1, start2 = text.index(first), text.rindex(second)
    assert_equal(
        "跨行保留内部换行，重复文字各自使用当前段落的位置",
        expected=[
            ("chunk-1", start1, start1 + len(first), first),
            ("chunk-2", start2, start2 + len(second), second),
        ],
        actual=[(part.chunk_id, part.start, part.end, part.quote) for part in chunks],
    )
    assert_equal("空行不产生段落", expected=[], actual=documents.split_text(" \r\n\t "))


def test_index(documents: ModuleType) -> None:
    """倒排索引将相邻词项映射到去重后的段落 ID"""
    chunks = [
        documents.Chunk("first", 0, 6, "Ab ab!"),
        documents.Chunk("second", 8, 14, "住宿住宿AB"),
    ]
    assert_equal(
        "大小写合并，重复词只登记一次，空格和标点切断词项",
        expected={
            "ab": ["first", "second"],
            "住宿": ["second"],
            "宿住": ["second"],
            "宿a": ["second"],
        },
        actual=documents.build_index(chunks),
    )


def test_publish(knowledge_store: ModuleType, documents: ModuleType, tmp_path: Path) -> None:
    """新版段落、索引和活动版本一次提交，写入失败后可重试"""
    path = tmp_path / "library.db"
    store = knowledge_store.Store(path)
    first = store.upload(SOURCE_ID, TITLE, OLD.encode())
    assert_equal("首版只是草稿时没有活动版本", expected=[], actual=store.lookup(SOURCE_ID, "住宿"))
    assert_equal("首版可发布", expected=True, actual=store.publish(SOURCE_ID, first))
    second = store.upload(SOURCE_ID, TITLE, NEW.encode())
    reader = knowledge_store.Store(path)

    def observe_during_build(chunks: list[Any]) -> dict[str, list[str]]:
        assert_equal(
            "构建期间仍可读取首版", expected=first, actual=reader.current_version(SOURCE_ID)
        )
        assert_equal(
            "构建期间新版独有词项还不可查询", expected=[], actual=reader.lookup(SOURCE_ID, "74")
        )
        result: dict[str, list[str]] = documents.build_index(chunks)
        return result

    # 在骨架的活动版本表拒绝首次切到新版，覆盖 UPDATE 和 INSERT 两种写法。
    with closing(sqlite3.connect(path, autocommit=True)) as db:
        for action in ("INSERT", "UPDATE"):
            db.execute(
                f"""
                CREATE TRIGGER fail_active_{action.lower()}
                BEFORE {action} ON active_versions WHEN NEW.version > 1
                BEGIN
                    SELECT RAISE(ABORT, 'active version update failed');
                END;
                """
            )

    try:
        published = store.publish(SOURCE_ID, second, observe_during_build)
    except sqlite3.IntegrityError:
        published = False
    assert_equal("活动版本写入失败，发布不能报成功", expected=False, actual=published)
    assert_equal(
        "写入失败后仍能通过旧索引命中首版",
        expected=[first],
        actual=[hit["version"] for hit in reader.lookup(SOURCE_ID, "68")],
    )
    assert_equal(
        "写入失败后草稿文本仍可读", expected=NEW, actual=reader.original(SOURCE_ID, second)
    )
    with closing(sqlite3.connect(path, autocommit=True)) as db:
        key = (SOURCE_ID, second)
        state = db.execute(
            """
            SELECT
                (SELECT COUNT(*) FROM chunks WHERE source_id = ? AND version = ?),
                (SELECT COUNT(*) FROM postings WHERE source_id = ? AND version = ?),
                (SELECT published FROM documents WHERE source_id = ? AND version = ?)
            """,
            key * 3,
        ).fetchone()
        assert_equal(
            "写入失败后无残留的新版段落与词项，版本还是草稿", expected=(0, 0, 0), actual=state
        )
        db.executescript("DROP TRIGGER fail_active_insert; DROP TRIGGER fail_active_update;")

    assert_equal(
        "修复写入故障后重试同一草稿",
        expected=True,
        actual=store.publish(SOURCE_ID, second, observe_during_build),
    )
    quote = "上海住宿上限 740 元。"
    start = NEW.index(quote)
    assert_equal(
        "重开连接，能按新词定位到新版的整段原文",
        expected=[
            {
                "sourceId": SOURCE_ID,
                "version": second,
                "chunkId": "chunk-2",
                "start": start,
                "end": start + len(quote),
                "quote": quote,
                "title": TITLE,
            }
        ],
        actual=reader.lookup(SOURCE_ID, "74"),
    )
    assert_equal("活动索引不再返回旧版独有的词", expected=[], actual=reader.lookup(SOURCE_ID, "68"))


def test_stale_publication(
    knowledge_store: ModuleType, documents: ModuleType, tmp_path: Path
) -> None:
    """晚完成的旧草稿不能盖掉已经发布的新版"""
    path = tmp_path / "library.db"
    store = knowledge_store.Store(path)
    slow = store.upload(SOURCE_ID, TITLE, OLD.encode())
    fast = store.upload(SOURCE_ID, TITLE, NEW.encode())
    other_worker = knowledge_store.Store(path)

    def publish_newer(chunks: list[Any]) -> dict[str, list[str]]:
        assert_equal(
            "较新的任务先完成", expected=True, actual=other_worker.publish(SOURCE_ID, fast)
        )
        result: dict[str, list[str]] = documents.build_index(chunks)
        return result

    assert_equal(
        "先构建后校验，拒绝晚到的旧草稿",
        expected=False,
        actual=call_within(lambda: store.publish(SOURCE_ID, slow, publish_newer), seconds=2),
    )
    assert_equal("活动版本仍是先发布的新版", expected=fast, actual=store.current_version(SOURCE_ID))


def test_retry(knowledge_store: ModuleType, tmp_path: Path) -> None:
    """可重试的索引失败保留活动版本，并允许重试同一草稿"""
    store = knowledge_store.Store(tmp_path / "library.db")
    first = store.upload(SOURCE_ID, TITLE, OLD.encode())
    assert_equal("原版已发布", expected=True, actual=store.publish(SOURCE_ID, first))
    failed = store.upload(SOURCE_ID, TITLE, NEW.encode())

    def fail(_chunks: list[Any]) -> dict[str, list[str]]:
        raise knowledge_store.IndexBuildError("模拟暂时无法构建索引")

    assert_equal(
        "构建错误转成失败结果", expected=False, actual=store.publish(SOURCE_ID, failed, fail)
    )
    assert_equal("失败后旧版继续使用", expected=first, actual=store.current_version(SOURCE_ID))
    assert_equal("失败草稿的原文还在", expected=NEW, actual=store.original(SOURCE_ID, failed))
    assert_equal("同一草稿重试应当成功", expected=True, actual=store.publish(SOURCE_ID, failed))
    assert_equal("重试沿用草稿版号", expected=failed, actual=store.current_version(SOURCE_ID))


def test_rollback(knowledge_store: ModuleType, tmp_path: Path) -> None:
    """回滚后查询使用指定的历史版本，两版原文仍可打开"""
    store = knowledge_store.Store(tmp_path / "library.db")
    first = store.upload(SOURCE_ID, TITLE, OLD.encode())
    second = store.upload(SOURCE_ID, TITLE, NEW.encode())
    assert_equal("首版发布成功", expected=True, actual=store.publish(SOURCE_ID, first))
    assert_equal("新版发布成功", expected=True, actual=store.publish(SOURCE_ID, second))
    assert_equal("回滚到曾发布的首版", expected=True, actual=store.rollback(SOURCE_ID, first))
    assert_equal(
        "回滚后索引恢复首版",
        expected=[first],
        actual=[item["version"] for item in store.lookup(SOURCE_ID, "68")],
    )
    assert_equal("回滚后新版暂时查不到", expected=[], actual=store.lookup(SOURCE_ID, "74"))
    assert_equal(
        "历史引用可以分别打开两版原文",
        expected=(OLD, NEW),
        actual=(store.original(SOURCE_ID, first), store.original(SOURCE_ID, second)),
    )


def test_unpublished_rollback(knowledge_store: ModuleType, tmp_path: Path) -> None:
    """回滚拒绝草稿和不存在的版本，保留当前活动版本"""
    store = knowledge_store.Store(tmp_path / "library.db")
    first = store.upload(SOURCE_ID, TITLE, OLD.encode())
    assert_equal("首版已发布", expected=True, actual=store.publish(SOURCE_ID, first))
    second = store.upload(SOURCE_ID, TITLE, NEW.encode())
    assert_equal("新版已发布", expected=True, actual=store.publish(SOURCE_ID, second))
    assert_equal("先切回首版", expected=True, actual=store.rollback(SOURCE_ID, first))
    draft = store.upload(SOURCE_ID, TITLE, b"unpublished")
    for version in (draft, draft + 10):
        assert_equal(
            "回滚只接受已经发布过的版本",
            expected=False,
            actual=store.rollback(SOURCE_ID, version),
        )
    assert_equal(
        "拒绝回滚后活动版本没有变化",
        expected=first,
        actual=store.current_version(SOURCE_ID),
    )
