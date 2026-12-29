from collections.abc import Iterator
from types import ModuleType

import pytest
from lesson_kit import environment_problem, import_target

from vector_db import Database, DatabaseUnavailable, open_database


@pytest.fixture(scope="session")
def vectors() -> ModuleType:
    return import_target("vector_search")


@pytest.fixture(scope="session")
def queries() -> ModuleType:
    return import_target("pgvector_sql")


@pytest.fixture(scope="session")
def shared_database() -> Iterator[Database]:
    try:
        with open_database() as database:
            yield database
    except DatabaseUnavailable as error:
        environment_problem(str(error))


@pytest.fixture
def database(shared_database: Database) -> Database:
    """每条用例拿到一张空表。"""
    shared_database.execute("DELETE FROM chunks")
    return shared_database
