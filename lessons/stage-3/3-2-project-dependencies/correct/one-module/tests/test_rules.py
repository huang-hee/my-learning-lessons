from pin_check import is_pinned


def test_pinned_and_loose_differ() -> None:
    for loose in ("a", "a>=1", "a==1.*"):
        assert is_pinned("a==1") != is_pinned(loose), loose
