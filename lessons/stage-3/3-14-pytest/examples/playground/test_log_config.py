import logging
import logging.config
from collections.abc import Iterator
from io import StringIO

import pytest


# region config
@pytest.fixture
def keep_root_logger() -> Iterator[None]:
    root = logging.getLogger()
    handlers, level = root.handlers[:], root.level
    yield
    root.handlers[:] = handlers
    root.setLevel(level)


def test_config_takes_over(caplog: pytest.LogCaptureFixture, keep_root_logger: None) -> None:
    stream = StringIO()
    logging.config.dictConfig(
        {
            "version": 1,
            "disable_existing_loggers": False,
            "handlers": {"out": {"class": "logging.StreamHandler", "stream": stream}},
            "root": {"level": "INFO", "handlers": ["out"]},
        }
    )
    logging.getLogger("app").info("reply_saved")

    print("caplog 收到", len(caplog.records), "条，stream 收到", stream.getvalue().strip())


# endregion config
