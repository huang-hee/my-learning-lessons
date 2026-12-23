import logging
from typing import TextIO


def configure_logging(stream: TextIO) -> None:
    logging.basicConfig(stream=stream, level=logging.DEBUG)
