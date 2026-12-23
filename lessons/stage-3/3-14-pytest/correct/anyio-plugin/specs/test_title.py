import pytest
from session_app.session_service import clean_title
from session_app.web.errors import ApiError


@pytest.mark.parametrize("length", [1, 2, 59, 60])
@pytest.mark.parametrize("padding", ["", " ", "\n\t"])
def test_valid(length: int, padding: str) -> None:
    assert clean_title(padding + "字" * length + padding) == "字" * length


@pytest.mark.parametrize("raw", ["", " ", "字" * 61, "字" * 200], ids=len)
def test_invalid(raw: str) -> None:
    with pytest.raises(ApiError) as caught:
        clean_title(raw)
    error = caught.value
    assert (error.status, error.code, error.details) == (
        400,
        "invalid_request",
        {"fields": ["title"]},
    )
