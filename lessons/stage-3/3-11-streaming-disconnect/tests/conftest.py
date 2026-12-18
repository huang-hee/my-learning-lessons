from collections.abc import Iterator
from types import ModuleType

import pytest
from lesson_kit import MockLlm, import_target, start_mock_llm


@pytest.fixture(scope="session")
def gateway() -> ModuleType:
    return import_target("chat_app")


@pytest.fixture(scope="session")
def model() -> Iterator[MockLlm]:
    with start_mock_llm() as mock:
        yield mock
