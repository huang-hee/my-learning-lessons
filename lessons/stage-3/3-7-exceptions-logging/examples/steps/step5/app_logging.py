# region config
import logging
import logging.config
from typing import TextIO

from request_logs import make_handler


def configure_logging(stream: TextIO) -> None:
    logging.config.dictConfig(
        {
            "version": 1,
            "disable_existing_loggers": False,
            "handlers": {"json": {"()": make_handler, "stream": stream}},
            "root": {"level": "INFO", "handlers": ["json"]},
            "loggers": {
                "httpx": {"level": "WARNING"},
                "httpcore": {"level": "WARNING"},
            },
        }
    )


# endregion config
