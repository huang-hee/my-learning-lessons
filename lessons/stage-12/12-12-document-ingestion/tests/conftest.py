from types import ModuleType

import pytest
from lesson_kit import import_target


@pytest.fixture(scope="session")
def documents() -> ModuleType:
    return import_target("documents")


@pytest.fixture(scope="session")
def knowledge_store() -> ModuleType:
    return import_target("knowledge_store")
