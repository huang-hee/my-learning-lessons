from session_app.session_service import clean_title


def test_clean_title_keeps_normal_title() -> None:
    assert clean_title("复盘") == "复盘"
