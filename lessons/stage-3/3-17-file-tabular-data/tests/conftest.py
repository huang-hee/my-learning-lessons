from types import ModuleType

import pytest
from lesson_kit import import_target


@pytest.fixture(scope="session")
def models() -> ModuleType:
    return import_target("models")


@pytest.fixture(scope="session")
def csv_input() -> ModuleType:
    return import_target("csv_input")


@pytest.fixture(scope="session")
def normalizers() -> ModuleType:
    return import_target("normalizers")


@pytest.fixture(scope="session")
def office_inputs() -> ModuleType:
    return import_target("office_inputs")


@pytest.fixture(scope="session")
def orders() -> ModuleType:
    return import_target("orders")
