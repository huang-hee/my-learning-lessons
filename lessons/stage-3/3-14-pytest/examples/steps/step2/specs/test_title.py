import pytest
from session_app.session_service import clean_title
from session_app.web.errors import ApiError


def test_clean_title_keeps_normal_title() -> None:
    assert clean_title("复盘") == "复盘"


@pytest.mark.parametrize(
    ("raw", "expected"),
    [("\t 复盘 \n", "复盘"), (" 中 ", "中"), ("🧪" * 60, "🧪" * 60)],
    ids=["trim", "min", "max"],
)
def test_clean_title_accepts_valid_title(raw: str, expected: str) -> None:
    assert clean_title(raw) == expected


@pytest.mark.parametrize(
    "raw",
    [" \t\n ", "中" * 61, "复盘\ud800"],
    ids=["empty", "too-long", "broken-char"],
)
def test_clean_title_rejects_invalid_title(raw: str) -> None:
    with pytest.raises(ApiError) as caught:
        clean_title(raw)

    assert caught.value.status == 400
    assert caught.value.details == {"fields": ["title"]}
