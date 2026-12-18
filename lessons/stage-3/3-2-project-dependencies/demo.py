"""3.2 示例：把项目复制到临时目录，当成一台新机器，看它能不能装起来、从别的目录跑起来。

pnpm lesson demo 3.2 运行参考答案；加 --mine 运行 workspace 里自己的项目。
在课程目录里也可以直接指定项目目录：uv run python demo.py starter
uv 都加了 --offline，示例不联网，只用本机 uv 缓存里的包。
"""

import os
import shutil
import sys
import tempfile
from pathlib import Path

from lesson_support.project import (
    COMMAND,
    RUNTIME_SYNC_ARGS,
    copy_project,
    offline_hint,
    read_pyproject,
    run,
    uv,
    venv_command,
)

LESSON_DIR = Path(__file__).resolve().parent
SAMPLE = "samples/demo-project.toml"


def target_dir() -> Path:
    if len(sys.argv) > 1:
        return (LESSON_DIR / sys.argv[1]).resolve()
    return Path(os.environ.get("LESSON_TARGET") or LESSON_DIR / "solution").resolve()


def show_run(label: str, args: list[str], cwd: Path) -> None:
    result = run(args, cwd=cwd)
    print(f"  {label}")
    if result.returncode in (0, 1) and "Traceback" not in result.stderr:
        for output in (result.stdout, result.stderr):
            for line in output.strip().splitlines():
                print(f"    {line}")
        print(f"    退出码：{result.returncode}")
    else:
        print(f"    ✗ {result.first_error()}")


def installed_packages(project: Path) -> list[str]:
    """干净环境里装了哪些包：看 site-packages 里的 .dist-info 目录。"""
    found = []
    for info in sorted(project.glob(".venv/**/site-packages/*.dist-info")):
        name, _, version = info.name.removesuffix(".dist-info").partition("-")
        found.append(f"{name}=={version}")
    return found


def main() -> None:
    source = target_dir()
    repo = LESSON_DIR.parent.parent.parent
    shown = source.relative_to(repo) if source.is_relative_to(repo) else source
    print(f"把 {shown.as_posix()} 复制到一个临时目录，当成刚 git clone 下来的新机器\n")
    with tempfile.TemporaryDirectory(prefix="lesson-3-2-demo-") as temp:
        project = copy_project(source, Path(temp) / "project")
        elsewhere = Path(temp) / "elsewhere"
        elsewhere.mkdir()

        print("① 项目自己说明了什么")
        data = read_pyproject(project)
        if data is None:
            print("  没有 pyproject.toml：不知道要哪个 Python、要装哪些包")
        else:
            info = data.get("project", {})
            print(f"  requires-python：{info.get('requires-python', '（没写）')}")
            print(f"  dependencies：{info.get('dependencies', '（没写）')}")
            print(f"  dependency-groups：{data.get('dependency-groups', '（没写）')}")
            lock = "有" if (project / "uv.lock").is_file() else "没有"
            print(f"  uv.lock：{lock}")

        print("\n② 按说明装一个只有运行依赖的干净环境")
        if data is None or not (project / "uv.lock").is_file():
            result = uv(["venv", "--offline", "--python", sys.executable, "--quiet"], cwd=project)
            print("  没有可以照着装的清单，只能建一个空环境" if result.ok else result.first_error())
        else:
            args = ["sync", "--locked", "--offline", *RUNTIME_SYNC_ARGS]
            result = uv([*args, "--python", sys.executable], cwd=project)
            print(f"  uv {' '.join(args)}")
            if result.ok:
                print(f"  装好了：{'、'.join(installed_packages(project))}")
            else:
                print(f"  ✗ {result.first_error()}")
                hint = offline_hint(result)
                if hint:
                    print(f"    {hint}")

        print("\n③ 运行")
        command = venv_command(project, COMMAND)
        python = venv_command(project, "python")
        if command.exists():
            shutil.copy(project / SAMPLE, elsewhere / "demo-project.toml")
            shutil.copy(project / SAMPLE, elsewhere / "pyproject.toml")
            show_run(
                f"在另一个目录里：{COMMAND} demo-project.toml",
                [str(command), "demo-project.toml"],
                elsewhere,
            )
            show_run(f"在同一个目录里、不带参数：{COMMAND}", [str(command)], elsewhere)
        elif (project / "scripts" / "check_pins.py").exists():
            show_run(
                f"在项目根目录、用干净环境的 Python：python scripts/check_pins.py {SAMPLE}",
                [str(python), "scripts/check_pins.py", SAMPLE],
                project,
            )
            show_run(
                "在另一个目录、用装着 packaging 的课程环境：python …/scripts/check_pins.py",
                [sys.executable, str(project / "scripts" / "check_pins.py"), str(project / SAMPLE)],
                elsewhere,
            )
        else:
            print(f"  ✗ 环境里没有 {COMMAND} 命令，也没有 scripts/check_pins.py")


if __name__ == "__main__":
    main()
