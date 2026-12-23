from types import ModuleType

import pytest
from lesson_kit import import_target


@pytest.fixture(scope="session")
def executor() -> ModuleType:
    return import_target("executor")


@pytest.fixture(scope="session")
def request_logs() -> ModuleType:
    return import_target("request_logs")


@pytest.fixture(scope="session")
def app_logging() -> ModuleType:
    return import_target("app_logging")
