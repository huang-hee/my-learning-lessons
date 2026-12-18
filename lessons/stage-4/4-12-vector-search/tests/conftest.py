from types import ModuleType

import pytest
from lesson_kit import import_target


@pytest.fixture(scope="session")
def vectors() -> ModuleType:
    return import_target("vector_search")
