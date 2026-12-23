# region source
import pytest

from examples.warn import old_search


def test_result() -> None:
    assert old_search("天气") == "结果：天气"


def test_warns() -> None:
    with pytest.warns(DeprecationWarning, match="改用 search"):
        old_search("天气")


# endregion source
