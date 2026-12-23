import time

import pytest


@pytest.mark.parametrize("step", range(4))
def test_takes_a_while(step: int) -> None:
    time.sleep(0.3)
    assert step < 4
