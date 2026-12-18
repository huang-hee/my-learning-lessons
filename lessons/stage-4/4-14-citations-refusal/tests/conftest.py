"""从被测目录导入引用校验模块。"""

from types import ModuleType

import pytest
from lesson_kit import import_target


@pytest.fixture(scope="session")
def policy() -> ModuleType:
    return import_target("citation_policy")
