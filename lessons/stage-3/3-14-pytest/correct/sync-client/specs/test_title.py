import pytest
from session_app.session_service import clean_title
from session_app.web.errors import ApiError


def fields_of_error(raw: str) -> object:
    with pytest.raises(ApiError, match="1～60") as caught:
        clean_title(raw)
    assert caught.value.details is not None
    return caught.value.details["fields"]


def test_blank_is_rejected() -> None:
    assert fields_of_error("\u3000 \n") == ["title"]


def test_length_limits() -> None:
    assert clean_title("a") == "a"
    assert len(clean_title("a" * 60)) == 60
    assert fields_of_error("a" * 61) == ["title"]


def test_inner_spaces_are_kept() -> None:
    assert clean_title("  第 1 周  复盘  ") == "第 1 周  复盘"
