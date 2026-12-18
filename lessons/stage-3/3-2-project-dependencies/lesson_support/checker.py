"""判题的各条要求共用的检查：同一个原因只检查一次，失败时每条要求拿到完全相同的说明。"""

import sys
import tomllib
from collections.abc import Callable
from pathlib import Path
from typing import Any

from lesson_kit import explain, lesson_dir

from lesson_support.project import (
    RUNTIME_SYNC_ARGS,
    Result,
    copy_project,
    offline_hint,
    python_problem,
    read_pyproject,
    uv,
)


def shown(path: Path) -> str:
    """说明里的路径：在仓库里时写成相对仓库根目录的路径，如 workspace/3.2。"""
    repo = lesson_dir().parents[2]
    return path.relative_to(repo).as_posix() if path.is_relative_to(repo) else str(path)


class Checker:
    def __init__(self, target: Path, workdir: Path) -> None:
        self.target = target
        self.workdir = workdir
        self._done: dict[str, object] = {}
        self.sync_results: dict[bool, Result] = {}

    def _once[T](self, key: str, compute: Callable[[], T]) -> T:
        if key not in self._done:
            try:
                self._done[key] = compute()
            except AssertionError as error:
                self._done[key] = error
        value = self._done[key]
        if isinstance(value, AssertionError):
            raise AssertionError(str(value))
        return value  # type: ignore[return-value]

    def pyproject(self) -> dict[str, Any]:
        """读 pyproject.toml；没有或写错时，用到它的要求都给出同一段说明。"""
        return self._once("pyproject", self._read)

    def _read(self) -> dict[str, Any]:
        where = shown(self.target)
        try:
            data = read_pyproject(self.target)
        except tomllib.TOMLDecodeError as error:
            raise AssertionError(
                explain(
                    f"{where}/pyproject.toml 不是合法的 TOML，uv 读不了它",
                    expected="能被解析的 pyproject.toml",
                    actual=str(error),
                )
            ) from None
        if data is None:
            raise AssertionError(
                explain(
                    f"{where} 里还没有 pyproject.toml："
                    "换一台机器，没人知道要装哪些包、用哪个 Python",
                    expected=f"{where}/pyproject.toml",
                    actual="没有这个文件",
                )
            )
        return data

    def lock(self) -> None:
        """uv.lock 存在，并且和 pyproject.toml 一致。"""
        self._once("lock", self._lock)

    def _lock(self) -> None:
        self.pyproject()
        where = shown(self.target)
        if not (self.target / "uv.lock").is_file():
            raise AssertionError(
                explain(
                    f"{where} 里没有 uv.lock：在练习目录里运行 uv lock 生成它（第一次需要联网）",
                    expected=f"{where}/uv.lock",
                    actual="没有这个文件",
                )
            )
        result = uv(["lock", "--check", "--offline"], cwd=self._copy("lock"))
        if not result.ok:
            raise AssertionError(
                explain(
                    "uv.lock 和 pyproject.toml 对不上：改了 pyproject.toml 之后没有重新锁定，"
                    "在练习目录里运行 uv lock",
                    expected="uv lock --check 通过",
                    actual=result.first_error(),
                )
            )

    def _copy(self, name: str) -> Path:
        return copy_project(self.target, self.workdir / name)

    def installed(self, *, dev: bool) -> Path:
        """按 uv.lock 在临时目录里装好环境，返回项目副本的目录。

        dev=False 只装运行依赖，项目本身不用可编辑方式安装，和别人装这个包时一样；
        dev=True 安装运行依赖和 dev 组，检查开发时的测试和工具。
        """
        return self._once("dev" if dev else "runtime", lambda: self._install(dev=dev))

    def _install(self, *, dev: bool) -> Path:
        self.lock()
        problem = python_problem(self.pyproject())
        if problem is not None:
            raise AssertionError(problem)
        copy = self._copy("dev" if dev else "runtime")
        args = ["sync", "--locked", "--offline", "--python", sys.executable]
        args += ["--no-default-groups", "--group", "dev"] if dev else RUNTIME_SYNC_ARGS
        result = uv(args, cwd=copy)
        if not result.ok:
            raise AssertionError(
                explain(
                    offline_hint(result)
                    or "按 uv.lock 在干净的环境里安装失败，原因见「实际」里 uv 的报错",
                    expected="uv sync --locked 成功",
                    actual=result.first_error(),
                )
            )
        self.sync_results[dev] = result
        return copy
