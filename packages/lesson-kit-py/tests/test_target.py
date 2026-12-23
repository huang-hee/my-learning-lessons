import sys
import time
from collections.abc import Iterator
from pathlib import Path

import pytest

from lesson_kit import LessonKitError, environment_problem, import_target, target_dir
from lesson_kit import _target as target_module


@pytest.fixture
def target(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Path]:
    monkeypatch.setenv("LESSON_TARGET", str(tmp_path))
    before = set(sys.modules)
    yield tmp_path
    for name in set(sys.modules) - before:
        del sys.modules[name]
    target_module._failures.clear()
    while str(tmp_path) in sys.path:
        sys.path.remove(str(tmp_path))
    while str(tmp_path / "src") in sys.path:
        sys.path.remove(str(tmp_path / "src"))


def write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def failure(name: str, **kwargs: float) -> list[str]:
    with pytest.raises(AssertionError) as caught:
        import_target(name, **kwargs)
    return str(caught.value).splitlines()


def test_target_dir_from_environment(target: Path) -> None:
    assert target_dir() == target.resolve()


def test_flat_modules_import_each_other_lazily(target: Path) -> None:
    write(target / "helpers.py", "def double(x: int) -> int:\n    return x * 2\n")
    write(
        target / "notes_app.py",
        "def run(x: int) -> int:\n    import helpers\n\n    return helpers.double(x)\n",
    )
    module = import_target("notes_app")
    # 延迟导入发生在导入之后：被测代码目录还在 sys.path 上（排在最后）
    assert module.run(2) == 4
    assert sys.path[-1] == str(target)


def test_src_layout_package(target: Path) -> None:
    write(target / "src" / "notes" / "__init__.py", "")
    write(target / "src" / "notes" / "cli.py", "from notes.store import NAME\n")
    write(target / "src" / "notes" / "store.py", "NAME = 'store'\n")
    assert import_target("notes.cli").NAME == "store"


def test_missing_file_lists_what_is_there(target: Path) -> None:
    write(target / "other.py", "")
    assert failure("notes_app")[2] == "实际：目录里有：other.py"


def test_module_level_error_is_cached(target: Path) -> None:
    write(target / "broken_mod.py", "import time\ntime.sleep(0.3)\nVALUE = 1 / 0\n")
    first = failure("broken_mod")
    assert "模块顶层的代码抛出了 ZeroDivisionError（除数是 0）" in first[0]
    assert first[1].endswith("broken_mod.py 第 3 行：VALUE = 1 / 0")
    started = time.monotonic()
    # 第二次直接给出同样的说明，不再导入一遍
    assert failure("broken_mod") == first
    assert time.monotonic() - started < 0.2


def test_import_that_never_ends(target: Path) -> None:
    write(target / "server_mod.py", "while True:\n    pass\n")
    started = time.monotonic()
    lines = failure("server_mod", timeout=0.3)
    assert time.monotonic() - started < 2
    assert "超过 0.3 秒还没结束" in lines[0]
    assert lines[-1] == "实际：一直没有导入完"


def test_exit_at_import(target: Path) -> None:
    write(target / "exit_mod.py", "import sys\nsys.exit(2)\n")
    assert failure("exit_mod")[-1] == "实际：调用了 sys.exit(2)"


def test_missing_dependency(target: Path) -> None:
    write(target / "dep_mod.py", "import not_installed_anywhere\n")
    lines = failure("dep_mod")
    assert "导入 not_installed_anywhere 失败" in lines[0]


def test_name_clash_with_loaded_module(target: Path) -> None:
    write(target / "json.py", "")
    with pytest.raises(LessonKitError, match="已经加载的模块重名"):
        import_target("json")


def test_environment_problem_is_written_for_the_judge(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    note = tmp_path / "environment"
    monkeypatch.setenv("MLL_JUDGE_ENVIRONMENT", str(note))
    with pytest.raises(LessonKitError, match="不是练习代码的问题"):
        environment_problem("端口被占了")
    assert note.read_text(encoding="utf-8") == "端口被占了"
