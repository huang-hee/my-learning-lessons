import pytest

from agent_core.config import ConfigError, load_config
from agent_core.store.runs import Run
from agent_core.web.cursor import resolve_cursor
from agent_core.web.errors import ApiError

BASE = {"API_KEYS": "k"}


class TestConfig:
    def test_defaults_and_lists(self) -> None:
        config = load_config({"API_KEYS": " a , ,b ", "CORS_ORIGINS": "x, y,"})
        assert config.api_keys == ("a", "b")
        assert config.cors_origins == ("x", "y")
        assert (config.host, config.port, config.heartbeat_ms) == ("127.0.0.1", 4020, 15_000)
        assert config.llm.base_url == "http://127.0.0.1:4010/v1"

    @pytest.mark.parametrize("name", ["HEARTBEAT_MS", "TOOL_TIMEOUT_MS", "LLM_TIMEOUT_MS"])
    @pytest.mark.parametrize(
        "value", ["0", "-1", "1.5", " 12", "+12", "1_000", "١٢", "abc", "2147483648"]
    )
    def test_rejects_bad_milliseconds(self, name: str, value: str) -> None:
        with pytest.raises(ConfigError, match=name):
            load_config({**BASE, name: value})

    @pytest.mark.parametrize(
        "env",
        [{}, {"API_KEYS": " , "}, {"API_KEYS": "a b"}, {**BASE, "LLM_BASE_URL": "localhost:4010"}],
    )
    def test_rejects_bad_settings(self, env: dict[str, str]) -> None:
        with pytest.raises(ConfigError):
            load_config(env)


def run(status: str = "running", last_seq: int = 5) -> Run:
    return Run(
        id="run_x", owner="o", session_id="ses_x", status=status,  # type: ignore[arg-type]
        input="i", output=None, error=None, last_seq=last_seq, steps=0,
        idempotency_key=None, request_hash=None, created_at="", updated_at="", ended_at=None,
    )  # fmt: skip


class TestCursor:
    @pytest.mark.parametrize(
        ("header", "after", "expected"),
        [(None, None, 0), (None, "03", 3), ("4", "1", 4), ("4", "abc", 4), ("0005", None, 5)],
    )
    def test_valid(self, header: str | None, after: str | None, expected: int) -> None:
        assert resolve_cursor(header, after, run()) == expected

    @pytest.mark.parametrize(
        ("header", "after"),
        [
            (None, ""),
            (None, "-1"),
            (None, "1.5"),
            (None, "6"),
            (None, "3\n"),
            (None, "٣"),
            (None, " 3"),
            ("x", "0"),
            (None, "9" * 5000),
        ],
    )
    def test_invalid(self, header: str | None, after: str | None) -> None:
        with pytest.raises(ApiError) as caught:
            resolve_cursor(header, after, run())
        assert caught.value.code == "invalid_cursor"

    def test_finished_run_at_last_seq_has_no_content(self) -> None:
        assert resolve_cursor(None, "5", run("completed")) is None
        assert resolve_cursor(None, "4", run("completed")) == 4
