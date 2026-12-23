import re
import time
from collections.abc import Callable
from pathlib import Path
from typing import LiteralString, cast

import psycopg
from alembic import command
from alembic.script import ScriptDirectory
from lesson_kit import (
    PythonProcess,
    assert_equal,
    assert_no_raise,
    assert_raises,
    explain,
    import_target,
    start_python,
    target_dir,
)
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
            "降回空库：会话和消息两张表都删掉",
            expected=set(),
            actual=set(inspect(engine).get_table_names()) & {"sessions", "messages"},
        )
        command.upgrade(make_config(empty_url), "head")
        assert_no_raise(lambda: command.check(make_config(empty_url)), note="空库可一次升到最新")
    finally:
        engine.dispose()


HAS_ARCHIVED = (
    "SELECT count(*) FROM information_schema.columns "
    "WHERE table_schema = 'public' AND table_name = 'sessions' AND column_name = 'archived'"
)
WAITING = (
    "SELECT count(*) FROM pg_stat_activity "
    "WHERE datname = current_database() AND wait_event_type = 'Lock'"
)


def number(connection: psycopg.Connection[tuple[object, ...]], query: LiteralString) -> int:
    row = connection.execute(query).fetchone()
    return cast(int, row[0]) if row else 0


def migrate_child(url: str, meeting: Path, name: str) -> PythonProcess:
    return start_python(
        [str(Path(__file__).with_name("migrate_child.py")), name],
        env={
            "MIGRATE_TARGET": str(target_dir()),
            "MIGRATE_URL": url,
            "MIGRATE_MEETING": str(meeting),
        },
        ready=r"(?m)^准备升级$",
        ready_timeout=60,
    )


def wait_until(condition: Callable[[], bool], *, seconds: float) -> bool:
    deadline = time.monotonic() + seconds
    while not condition():
        if time.monotonic() > deadline:
            return False
        time.sleep(0.05)
    return True


def last_error(process: PythonProcess) -> str:
    """最后一行异常，加上读者自己的文件里出错的位置。"""
    lines = [
        line for line in process.stderr.splitlines() if re.match(r"[\w.]+(Error|Exception)\b", line)
    ]
    text = lines[-1] if lines else "没有报错文字"
    frames = re.findall(r'File "(.+?)", line (\d+)', process.stderr)
    own = [(Path(file), line) for file, line in frames if Path(file).is_relative_to(target_dir())]
    if not own:
        return text
    file, line = own[-1]
    return f"{text}（{file.relative_to(target_dir())} 第 {line} 行）"


# 判题临时加的第二个待执行迁移。另一个进程也读完迁移记录，或者确认它还在排队，才继续加列：
# 锁如果随第一个迁移放掉了，两个进程会在这里撞上。
EXTRA_MIGRATION = """
import os
import time
from pathlib import Path

from alembic import op
from sqlalchemy import text

revision = "judge_extra"
down_revision = {head!r}


def upgrade():
    meeting = Path(os.environ["MIGRATE_MEETING"])
    waiting_since = None
    deadline = time.monotonic() + 3
    while len(list(meeting.glob("read-*"))) < 2 and time.monotonic() < deadline:
        waiting = op.get_bind().scalar(text("SELECT count(*) FROM pg_locks WHERE NOT granted"))
        waiting_since = (waiting_since or time.monotonic()) if waiting else None
        if waiting_since and time.monotonic() - waiting_since > 0.5:
            break
        time.sleep(0.02)
    op.execute("ALTER TABLE sessions ADD COLUMN judge_extra integer")
"""
# 能让别的进程排队的锁：咨询锁，或者比普通读取更强的表锁、行锁
HELD = (
    "SELECT count(*) FROM pg_locks WHERE granted AND pid <> pg_backend_pid() AND "
    "(locktype = 'advisory' OR locktype = 'relation' AND mode <> 'AccessShareLock')"
)
# 先到的进程停这么久。课文的 lock_timeout 是 3 秒，写在拿咨询锁之前时，后到的会等不及
HOLD_SECONDS = 4


def test_two_processes(empty_url: str, tmp_path: Path) -> None:
    """两个进程同时迁移时，都正常结束，迁移只执行一次"""
    make_config = import_target("migration_config").migration_config
    command.upgrade(make_config(empty_url), "0001")
    head = ScriptDirectory.from_config(make_config(empty_url)).get_current_head()
    (tmp_path / "versions").mkdir()
    (tmp_path / "versions" / "judge_extra.py").write_text(
        EXTRA_MIGRATION.format(head=head), encoding="utf-8"
    )
    with (
        psycopg.connect(empty_url, autocommit=True) as admin,
        migrate_child(empty_url, tmp_path, "a") as first,
        migrate_child(empty_url, tmp_path, "b") as second,
    ):
        processes = [first, second]

        def both_read() -> bool:
            return len(list(tmp_path.glob("read-*"))) == 2

        def exited() -> list[PythonProcess]:
            return [process for process in processes if process.returncode is not None]

        # 两个都读到旧的迁移记录，或者一个在等另一个，才往下走；用别的办法排队的，等 5 秒。
        wait_until(lambda: both_read() or bool(exited()) or number(admin, WAITING) > 0, seconds=5)
        if not both_read():
            in_database = number(admin, HELD) > 0 or number(admin, WAITING) > 0
            wait_until(lambda: bool(exited()), seconds=HOLD_SECONDS)
            check_second_waits(exited(), number(admin, HAS_ARCHIVED))
            if not in_database:
                raise AssertionError(
                    explain(
                        "后到的进程在等，但数据库里看不到任何一把锁。锁文件只管一台机器，"
                        "几个副本多半不在同一台上",
                        expected="锁拿在数据库里，例如 pg_advisory_xact_lock",
                        actual="先到的进程没有持有咨询锁，也没有锁住表或行",
                    )
                )
        (tmp_path / "gate").touch()
        codes = [process.wait(60) for process in processes]
        if codes != [0, 0]:
            failed = processes[0] if codes[0] else processes[1]
            raise AssertionError(
                explain(
                    "两个进程同时从 0001 升级，有两个待执行的迁移。没有排队，或者第一个迁移提交时"
                    "锁就放掉了，两边会各执行一遍。检查 env.py 是不是先拿到锁再读迁移记录，"
                    "并且一直拿到最后一个迁移做完",
                    expected="两个进程都以 0 退出，后到的发现没有要做的",
                    actual=f"退出码 {codes[0]} 和 {codes[1]}，{last_error(failed)}",
                )
            )
        if number(admin, HAS_ARCHIVED) != 1:
            raise AssertionError(
                explain(
                    "两个进程都正常结束后，看 sessions 表有没有 archived 列",
                    expected="有",
                    actual="没有，检查新增 archived 的迁移写了没有",
                )
            )


def check_second_waits(exited: list[PythonProcess], archived: int) -> None:
    """先到的还停在第一个迁移之前，后到的不该已经退出。"""
    if not exited or archived:
        return
    process = exited[0]
    if process.returncode == 0:
        raise AssertionError(
            explain(
                "迁移还没做完，后到的进程就正常退出了，它接着会启动依赖新结构的程序",
                expected="后到的进程等前一个做完再结束",
                actual="退出码 0，而 archived 列还没有加上",
            )
        )
    raise AssertionError(
        explain(
            f"先到的进程迁移了 {HOLD_SECONDS} 秒，后到的在排队。lock_timeout 也管咨询锁，"
            "写在拿锁之前，后到的会等不及",
            expected="后到的进程一直等到前一个做完",
            actual=f"还在排队就退出了，{last_error(process)}",
        )
    )


def test_lock_timeout(empty_url: str, tmp_path: Path) -> None:
    """有事务占着表时，迁移在 10 秒内放弃并报错，原有结构不变"""
    make_config = import_target("migration_config").migration_config
    command.upgrade(make_config(empty_url), "0001")
    (tmp_path / "gate").touch()
    with (
        psycopg.connect(empty_url, autocommit=True) as admin,
        psycopg.connect(empty_url) as report,
        migrate_child(empty_url, tmp_path, "only") as child,
    ):
        report.execute("SELECT count(*) FROM sessions")
        wait_until(lambda: child.returncode is not None or number(admin, WAITING) > 0, seconds=60)
        # 从看到它开始等锁算起，多给几秒留给忙的机器
        gave_up = wait_until(lambda: child.returncode is not None, seconds=15)
        if not gave_up:
            raise AssertionError(
                explain(
                    "一个读过 sessions 的事务没有结束，加列在等表锁，后来的查询都排在它后面",
                    expected="等到自己设的时限就放弃，以非 0 退出，过一会儿再重试",
                    actual="15 秒后还在等锁",
                )
            )
        if number(admin, HAS_ARCHIVED):
            raise AssertionError(
                explain(
                    "读 sessions 的事务还没有结束，看 archived 列加上没有",
                    expected="没有加上，表结构不变",
                    actual="已经加上了",
                )
            )
        if child.returncode == 0:
            raise AssertionError(
                explain(
                    "等不到表锁时，迁移进程要报错。还没写新增 archived 的迁移，也会走到这里",
                    expected="非 0 退出码，发布流程才知道要重试",
                    actual="退出码 0，archived 列没有加上",
                )
            )
        report.rollback()
    assert_no_raise(
        lambda: command.upgrade(make_config(empty_url), "head"), note="表空出来之后，重新执行迁移"
    )
    with psycopg.connect(empty_url) as reader:
        if number(reader, HAS_ARCHIVED) != 1:
            raise AssertionError(
                explain(
                    "表空出来之后重新执行迁移，看 archived 列加上没有",
                    expected="加上了",
                    actual="没有加上",
                )
            )
