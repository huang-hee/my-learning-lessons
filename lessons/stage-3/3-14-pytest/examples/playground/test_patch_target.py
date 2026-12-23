from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import patch

from examples.playground import clock, snapshot

FIXED = datetime(2026, 1, 2, tzinfo=UTC)


# region target
def test_patch_the_definition(tmp_path: Path) -> None:
    path = tmp_path / "status.txt"
    with patch("examples.playground.clock.read_time", autospec=True, return_value=FIXED):
        snapshot.save_snapshot(path)
        print("clock.read_time 已替换：", clock.read_time() == FIXED)
    print("文件里是固定时间：", path.read_text(encoding="utf-8") == FIXED.isoformat())


def test_patch_the_user(tmp_path: Path) -> None:
    path = tmp_path / "status.txt"
    with patch("examples.playground.snapshot.read_time", autospec=True, return_value=FIXED) as fake:
        snapshot.save_snapshot(path)
    fake.assert_called_once_with()
    print("文件里是固定时间：", path.read_text(encoding="utf-8") == FIXED.isoformat())


# endregion target
