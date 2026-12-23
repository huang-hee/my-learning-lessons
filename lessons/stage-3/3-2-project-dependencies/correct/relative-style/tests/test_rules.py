import pytest

import pin_check


@pytest.mark.parametrize(
    ("text", "expected"),
    [("httpx==0.29.0", True), ("httpx", False), ("mypy==2.*", False), ("a>=1,<2", False)],
)
def test_is_pinned(text: str, expected: bool) -> None:
    assert pin_check.is_pinned(text) is expected
