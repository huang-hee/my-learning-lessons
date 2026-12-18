from datetime import UTC, datetime
from pathlib import Path

import pytest

from examples.playground import snapshot


def test_save_snapshot(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setattr(snapshot, "read_time", lambda: datetime(2026, 1, 2, tzinfo=UTC))
    path = tmp_path / "status.txt"

    with caplog.at_level("INFO", logger=snapshot.__name__):
        snapshot.save_snapshot(path)

    assert path.read_text(encoding="utf-8") == "2026-01-02T00:00:00+00:00"
    assert caplog.messages == ["已保存 status.txt"]
