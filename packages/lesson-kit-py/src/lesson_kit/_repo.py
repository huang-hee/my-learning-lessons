"""找到仓库根目录：临时服务和模拟模型都由仓库里的 Node 代码提供。"""

from functools import cache
from pathlib import Path

from lesson_kit._errors import LessonKitError, explain

# 用这个文件认出仓库根目录：它是临时服务的命令行入口
_MARKER = Path("packages", "lesson-kit", "src", "services", "cli.ts")


@cache
def repo_root() -> Path:
    """依次从本包所在位置、当前目录向上找。

    本包以可编辑方式安装，源码就在仓库里；课程的虚拟环境也在仓库里，两条路都能找到。
    """
    starts = [Path(__file__).resolve(), Path.cwd().resolve()]
    for start in starts:
        for directory in [start, *start.parents]:
            if (directory / _MARKER).is_file():
                return directory
    raise LessonKitError(
        explain(
            "判题要用仓库里的 Node 工具，但从本包和当前目录向上都没找到仓库根目录",
            expected=f"某一级目录下有 {_MARKER.as_posix()}",
            actual=f"从 {starts[0].parent} 和 {starts[1]} 向上都没有",
        )
    )


def shown_path(path: Path) -> str:
    """给学习者看的路径：在仓库里时相对仓库根目录（如 workspace/3.1/tools.py），否则原样。"""
    try:
        root = repo_root()
    except LessonKitError:
        return str(path)
    resolved = path.resolve()
    if resolved.is_relative_to(root):
        return resolved.relative_to(root).as_posix()
    return str(path)


def node_executable() -> str:
    """PATH 上的 node；Windows 上是 node.exe。"""
    from shutil import which

    found = which("node")
    if found is None:
        raise LessonKitError(
            explain(
                "判题要用 Node 启动临时服务，但 PATH 上没有 node",
                expected="能运行 node",
                actual="PATH 里找不到 node",
            )
        )
    return found
