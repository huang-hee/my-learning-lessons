from pin_check.rules import find_unpinned, is_pinned


def test_exact_version_is_pinned() -> None:
    assert is_pinned("httpx==0.29.0")
    assert is_pinned("uvicorn[standard]==0.58.0")


def test_ranges_and_wildcards_are_not_pinned() -> None:
    for text in ["httpx", "httpx>=0.28", "pydantic~=2.14", "mypy==2.*", "ruff>=0.17,<0.18"]:
        assert not is_pinned(text), text


def test_find_unpinned_in_all_groups() -> None:
    data = {
        "project": {"dependencies": ["packaging==26.4", "httpx>=0.28"]},
        "dependency-groups": {"dev": ["pytest==9.2.0", "ruff", {"include-group": "lint"}]},
    }
    assert find_unpinned(data) == [
        ("dependencies", "httpx>=0.28"),
        ("dependency-groups.dev", "ruff"),
    ]
