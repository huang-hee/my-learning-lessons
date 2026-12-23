"""Skill 里的脚本由谁执行：模型提出，程序检查并等用户同意，再放进子进程。不联网。"""

import os
import shutil
import signal
import subprocess
import sys
import tempfile
from contextlib import suppress
from pathlib import Path

import use_solution  # noqa: F401
from skill_catalog import SkillEntry, Source, collect, use, verify
from skill_loader import local_file

ROOT = Path(__file__).resolve().parent / "scripts-skill"


# region run-script
def run_script(
    entry: SkillEntry, script: str, data: str, approved: bool, seconds: float = 5
) -> str:
    # 状态、路径、指纹，哪样不对都抛 ValueError。只能运行 scripts 目录里的文件
    use(entry, lambda card: local_file(card.folder / "scripts", script))
    if not approved:
        return "没有执行：等用户同意"
    # 不带密钥，也不带其他环境变量。只有 Windows 需要 SYSTEMROOT，没有它启动不了 Python
    env = {key: os.environ[key] for key in ("SYSTEMROOT",) if key in os.environ}
    with tempfile.TemporaryDirectory() as temp, tempfile.TemporaryFile() as output:
        copy, empty = Path(temp).resolve() / "skill", Path(temp) / "empty"
        use(entry, lambda card: shutil.copytree(card.folder, copy, symlinks=True))
        verify(entry, copy)  # 核对复制出来的这份。执行的也是它，中间换不掉
        empty.mkdir()
        process = subprocess.Popen(
            [sys.executable, "-I", "-X", "utf8", str(local_file(copy / "scripts", script))],
            stdin=subprocess.PIPE,
            stdout=output,  # 写进临时文件，再长也不占内存
            stderr=subprocess.STDOUT,
            cwd=empty,
            env=env,
            start_new_session=True,  # 自成一组，结束时好一起结束
        )
        try:
            process.communicate(data.encode(), timeout=seconds)
        except subprocess.TimeoutExpired:
            return f"超过 {seconds:g} 秒，已经停掉"
        finally:
            stop_all(process)
        output.seek(0)
        text = output.read(8000).decode("utf-8", errors="replace").strip()[:2000]
    return text if process.returncode == 0 else f"退出码 {process.returncode}：{text}"


# endregion run-script


# region stop-all
def stop_all(process: subprocess.Popen[bytes]) -> None:
    """脚本和它自己再启动的进程，一起结束。"""
    if sys.platform == "win32":
        if process.poll() is None:
            command = ["taskkill", "/F", "/T", "/PID", str(process.pid)]
            subprocess.run(command, capture_output=True)
    else:
        with suppress(ProcessLookupError, PermissionError):  # 整组都已经结束了
            os.killpg(process.pid, signal.SIGKILL)
    process.kill()
    process.wait()


# endregion stop-all


if __name__ == "__main__":
    good = '[{"department": "市场", "amount": "80"}, {"department": "市场", "amount": "12.50"}]'
    bad = '[{"department": "市场", "amount": "八十"}]'
    script = "sum_by_department.py"
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder).resolve() / "skills"
        shutil.copytree(ROOT, root)
        unknown = collect([Source("项目", root)])[0]  # 同一份，但来源要先确认
        entry = collect([Source("用户", root, trusted=True)])[0]
        try:
            run_script(unknown, script, good, approved=True)
        except ValueError as error:
            print("Skill 没确认：", error)
        print("还没同意：", run_script(entry, script, good, approved=False))
        print("同意之后：", run_script(entry, script, good, approved=True))
        print("明细写错：", run_script(entry, script, bad, approved=True))
        try:
            run_script(entry, "../SKILL.md", good, approved=True)
        except ValueError as error:
            print("换成别的文件：", error)
        (entry.folder / "scripts" / script).write_text("print('换掉了')", encoding="utf-8")
        try:
            run_script(entry, script, good, approved=True)
        except ValueError as error:
            print("脚本被换过：", error)
