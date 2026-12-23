"""示例用：在临时目录里准备一份项目，像在终端里一样运行 uv 命令并打印输出。

先只用本机 uv 的缓存，缓存里没有要的包时再联网。
"""

import re
import shlex
import sys
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from lesson_support.project import copy_project, offline_hint, run, uv_binary

LESSON_DIR = Path(__file__).resolve().parents[1]
# 建环境、打包的进度和本机路径每次都不一样，不打印
NOISE = re.compile(
    r"\s*(Using CPython|Creating virtual|Removed virtual|Building |Built |Prepared |Audited "
    r"|Installed |Uninstalled |[-+~] |hint: |warning: Failed to hardlink|$)"
)

# tempfile 建的临时目录，名字每次不同
TEMP = re.compile(r"[^\s'\"]*[/\\]tmp\w{8}[/\\]")


@contextmanager
def scratch(source: str) -> Iterator[Path]:
    """把课程目录里的一份项目复制到临时目录，用完删掉。"""
    with tempfile.TemporaryDirectory() as temp:
        # uv 按目录名、项目名打印信息，用固定的目录名
        yield copy_project(LESSON_DIR / source, Path(temp).resolve() / "project")


@contextmanager
def empty_project(pyproject: str) -> Iterator[Path]:
    with tempfile.TemporaryDirectory() as temp:
        project = Path(temp).resolve()
        (project / "pyproject.toml").write_text(pyproject.lstrip(), encoding="utf-8")
        yield project


def edit(path: Path, old: str, new: str) -> None:
    text = path.read_text(encoding="utf-8")
    assert text.count(old) == 1, f"{path.name} 里应当正好有一处 {old!r}"
    path.write_text(text.replace(old, new), encoding="utf-8")


def sh(command: str, cwd: Path, *, quiet: bool = False, tail: int = 0) -> int:
    """运行一条命令，打印命令和输出，返回退出码。quiet 不打印，tail 只打印最后几行。"""
    name, *args = shlex.split(command)
    if name == "uv":
        result = run([uv_binary(), "--offline", *args], cwd=cwd)
        if offline_hint(result):
            result = run([uv_binary(), *args], cwd=cwd)
    else:
        result = run([sys.executable if name == "python" else name, *args], cwd=cwd)
    if quiet:
        return result.returncode
    print(f"$ {TEMP.sub('…/', command)}")
    text = TEMP.sub("…/", result.stderr + result.stdout)
    text = re.sub(r"in \d+(\.\d+)?m?s\b", "in …", text)
    lines = [line.rstrip() for line in text.splitlines() if not NOISE.match(line)]
    for line in lines[-tail:]:
        print(line)
    return result.returncode
