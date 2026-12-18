from collections.abc import Callable, Sequence

import pytest
from lesson_kit import target_dir
from logic import exchange


@pytest.fixture
def transact() -> Callable[[Sequence[object]], list[dict[str, object]]]:
    return lambda messages: exchange(target_dir(), messages)
