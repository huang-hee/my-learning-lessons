from types import ModuleType

import pytest
from lesson_kit import import_target


@pytest.fixture(scope="session")
def stats() -> ModuleType:
    return import_target("list_stats")


@pytest.fixture(scope="session")
def source_module() -> ModuleType:
    return import_target("stats_source")


@pytest.fixture(scope="session")
def cache_module() -> ModuleType:
    return import_target("policy_cache")
