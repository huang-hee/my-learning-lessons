import psycopg
from alembic import command
from lesson_kit import assert_equal, assert_no_raise, assert_raises, import_target
from sqlalchemy import create_engine, inspect

OLD_INSERT = """
    INSERT INTO sessions (id, owner_id, title, created_at, updated_at)
    VALUES (%s, 'owner', '旧程序填写的标题', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
"""


OLD_MESSAGE_INSERT = """
    INSERT INTO messages (id, session_id, role, content, created_at)
    VALUES (%s, %s, %s, '迁移前的消息', CURRENT_TIMESTAMP)
"""


def assert_preserved_messages(writer: psycopg.Connection[tuple[object, ...]], stage: str) -> None:
    rows = writer.execute("SELECT id, session_id, role, content FROM messages ORDER BY id")
    assert_equal(
        f"{stage}保留已有消息的会话归属、角色和内容",
        expected=[("msg_before", "ses_before", "user", "迁移前的消息")],
        actual=rows.fetchall(),
    )
    assert_raises(
        psycopg.errors.CheckViolation,
        lambda: writer.execute(OLD_MESSAGE_INSERT, ("msg_bad_role", "ses_before", "system")),
        note=f"{stage}仍须拒绝无效消息角色，保留基线的角色约束",
    )
    assert_raises(
        psycopg.errors.ForeignKeyViolation,
        lambda: writer.execute(OLD_MESSAGE_INSERT, ("msg_orphan", "ses_absent", "user")),
        note=f"{stage}仍须拒绝找不到所属会话的消息，保留基线的外键",
    )


def test_migrate(empty_url: str) -> None:
    """迁移与模型一致，保留旧写入口并能逐级降回空库"""
    make_config = import_target("migration_config").migration_config
    assert_no_raise(lambda: command.upgrade(make_config(empty_url), "0001"), note="空库先升到基线")
    with psycopg.connect(empty_url, autocommit=True) as writer:
        writer.execute(OLD_INSERT, ("ses_before",))
        writer.execute(OLD_MESSAGE_INSERT, ("msg_before", "ses_before", "user"))
        assert_no_raise(
            lambda: command.upgrade(make_config(empty_url), "head"),
            note="有数据的旧库应能升级到最新，检查新增的非空归档列是否有数据库默认值",
        )
        assert_no_raise(
            lambda: writer.execute(OLD_INSERT, ("ses_after",)),
            note="旧 SQL 省略 archived 也应写入成功，检查迁移里的数据库默认值",
        )
        assert_preserved_messages(writer, "升级到最新后")
        columns = writer.execute(
            "SELECT is_nullable FROM information_schema.columns "
            "WHERE table_schema = 'public' AND table_name = 'sessions' AND column_name = 'archived'"
        ).fetchall()
        assert_equal("新列要存在并且禁止 NULL", expected=[("NO",)], actual=columns)
        rows = writer.execute("SELECT id, archived FROM sessions ORDER BY id").fetchall()
        assert_equal(
            "升级前的行和旧程序升级后插入的行都有默认归档值",
            expected=[("ses_after", False), ("ses_before", False)],
            actual=rows,
        )
    assert_no_raise(
        lambda: command.check(make_config(empty_url)), note="最新结构与 ORM 模型无可检测差异"
    )
    assert_no_raise(
        lambda: command.downgrade(make_config(empty_url), "0001"), note="降回基线只移除归档列"
    )
    engine = create_engine(import_target("database").database_url(empty_url))
    try:
        baseline_columns = {item["name"] for item in inspect(engine).get_columns("sessions")}
        assert_equal(
            "降级后恢复基线列结构",
            expected={"id", "title", "owner_id", "created_at", "updated_at"},
            actual=baseline_columns,
        )
        with psycopg.connect(empty_url, autocommit=True) as writer:
            assert_preserved_messages(writer, "降回基线后")
            writer.execute(OLD_INSERT, ("ses_downgrade",))
            rows = writer.execute("SELECT id FROM sessions ORDER BY id").fetchall()
            assert_equal(
                "降级保留会话且旧程序仍可继续写",
                expected=[("ses_after",), ("ses_before",), ("ses_downgrade",)],
                actual=rows,
            )
        command.downgrade(make_config(empty_url), "base")
        assert_equal(
            "降回空库：没有课程业务表",
            expected=set(),
            actual=set(inspect(engine).get_table_names()) - {"alembic_version"},
        )
        command.upgrade(make_config(empty_url), "head")
        assert_no_raise(lambda: command.check(make_config(empty_url)), note="空库可一次升到最新")
    finally:
        engine.dispose()
