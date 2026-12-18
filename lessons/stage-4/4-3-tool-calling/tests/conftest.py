from types import ModuleType

import pytest
from lesson_kit import import_target


@pytest.fixture(scope="session")
def tools() -> ModuleType:
    return import_target("round_tools")
