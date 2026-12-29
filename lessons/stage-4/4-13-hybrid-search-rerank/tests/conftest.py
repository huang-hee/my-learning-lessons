from types import ModuleType

import pytest
from lesson_kit import import_target


@pytest.fixture(scope="session")
def retrieval() -> ModuleType:
    return import_target("retrieval")
