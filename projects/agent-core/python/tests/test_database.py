import asyncio
import os
import sqlite3
import sys
from pathlib import Path

import pytest

from agent_core.db.instance_lock import InstanceLockError, hold_instance_lock
from agent_core.db.transaction import transaction

PROJECT = Path(__file__).resolve().parents[1]


def memory_db() -> sqlite3.Connection:
    db = sqlite3.connect(":memory:", autocommit=True)
    db.execute("CREATE TABLE t (id INTEGER PRIMARY KEY)")
    return db


class TestTransaction:
    def test_rolls_back_everything_on_error(self) -> None:
        db = memory_db()
        with pytest.raises(RuntimeError, match="中途失败"), transaction(db):
            db.execute("INSERT INTO t VALUES (1)")
            raise RuntimeError("中途失败")
        assert db.execute("SELECT COUNT(*) FROM t").fetchone() == (0,)

    def test_original_error_when_sqlite_already_rolled_back(self) -> None:
        db = memory_db()
        db.execute("INSERT INTO t VALUES (1)")
        with pytest.raises(sqlite3.IntegrityError, match="UNIQUE"), transaction(db):
            db.execute("INSERT OR ROLLBACK INTO t VALUES (1)")
        assert not db.in_transaction

    def test_nested_joins_outer(self) -> None:
        db = memory_db()
        with pytest.raises(RuntimeError), transaction(db):
            with transaction(db):
                db.execute("INSERT INTO t VALUES (1)")
            raise RuntimeError
        assert db.execute("SELECT COUNT(*) FROM t").fetchone() == (0,)


class TestInstanceLock:
    def test_second_lock_fails_and_release_allows_again(self, tmp_path: Path) -> None:
        db_path = str(tmp_path / "a.db")
        with hold_instance_lock(db_path):
            with pytest.raises(InstanceLockError, match="正被另一个实例使用"):
                with hold_instance_lock(db_path):
                    pass
        with hold_instance_lock(db_path):
            pass

    def test_different_files_do_not_interfere(self, tmp_path: Path) -> None:
        with hold_instance_lock(str(tmp_path / "b.db")), hold_instance_lock(str(tmp_path / "c.db")):
            pass

    @pytest.mark.skipif(os.name == "nt", reason="Windows 建符号链接需要额外权限")
    def test_symlink_uses_the_same_lock(self, tmp_path: Path) -> None:
        (tmp_path / "real.db").touch()
        (tmp_path / "link.db").symlink_to(tmp_path / "real.db")
        with hold_instance_lock(str(tmp_path / "real.db")):
            with pytest.raises(InstanceLockError, match="正被另一个实例使用"):
                with hold_instance_lock(str(tmp_path / "link.db")):
                    pass

    @pytest.mark.skipif(os.name == "nt", reason="Windows 建符号链接需要额外权限")
    def test_dangling_symlink_is_refused(self, tmp_path: Path) -> None:
        (tmp_path / "dangling.db").symlink_to(tmp_path / "missing.db")
        with pytest.raises(InstanceLockError, match="符号链接"):
            with hold_instance_lock(str(tmp_path / "dangling.db")):
                pass

    @pytest.mark.skipif(os.name == "nt" or os.geteuid() == 0, reason="只读权限对 root 不生效")
    def test_readonly_lock_file(self, tmp_path: Path) -> None:
        lock = tmp_path / "r.db.lock"
        lock.write_bytes(b"")
        lock.chmod(0o444)
        with pytest.raises(InstanceLockError, match="只读"):
            with hold_instance_lock(str(tmp_path / "r.db")):
                pass

    def test_corrupt_lock_file(self, tmp_path: Path) -> None:
        (tmp_path / "x.db.lock").write_text("not a sqlite file " * 20)
        with pytest.raises(InstanceLockError, match="已损坏"):
            with hold_instance_lock(str(tmp_path / "x.db")):
                pass

    def test_lock_path_is_directory(self, tmp_path: Path) -> None:
        (tmp_path / "d.db.lock").mkdir()
        with pytest.raises(InstanceLockError, match="无法打开锁文件"):
            with hold_instance_lock(str(tmp_path / "d.db")):
                pass

    async def test_two_processes_exactly_one_wins(self, tmp_path: Path) -> None:
        """10 组同时跑，每组两个进程抢同一个数据文件。"""

        async def race(round: int) -> list[str]:
            db_path = str(tmp_path / f"race-{round}.db")
            return sorted(await asyncio.gather(spawn_locker(db_path), spawn_locker(db_path)))

        for outputs in await asyncio.gather(*(race(round) for round in range(10))):
            assert outputs[0] == "locked", outputs
            assert outputs[1].startswith("refused:数据文件"), outputs

    async def test_killed_process_releases_lock(self, tmp_path: Path) -> None:
        db_path = str(tmp_path / "killed.db")
        child = await asyncio.create_subprocess_exec(
            sys.executable, "-m", "tests.lock_child", db_path, "60000",
            cwd=PROJECT, stdout=asyncio.subprocess.PIPE,
        )  # fmt: skip
        assert child.stdout is not None
        assert (await child.stdout.readline()).decode().strip() == "locked"
        child.kill()
        await child.wait()
        with hold_instance_lock(db_path):
            pass


async def spawn_locker(db_path: str) -> str:
    child = await asyncio.create_subprocess_exec(
        sys.executable, "-m", "tests.lock_child", db_path, "1500",
        cwd=PROJECT, stdout=asyncio.subprocess.PIPE,
    )  # fmt: skip
    output, _ = await child.communicate()
    return output.decode().strip()
